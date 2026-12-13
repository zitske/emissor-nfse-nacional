// Uploads the A1 certificate as secrets of the Worker: the .pfx in base64, split into CERT_PFX_B64_1.._N because a
// secret holds at most 5 kB, plus CERT_PASSWORD; parts left over from a bigger certificate are deleted.
// Usage: pnpm run certificate <file.pfx>. Asks for the password, or reads it from CERT_PASSWORD.
// package.json runs it with --openssl-legacy-provider, so older .pfx files (RC2/3DES) open here as in the container.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createSecureContext, TLSSocket } from 'node:tls'
import { unstable_readConfig } from 'wrangler'

const PART_SIZE = 4000
const PART_NAME = /^CERT_PFX_B64_(\d+)$/
const ROOT = join(import.meta.dirname, '..')
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js')

const fail = (message) => {
  console.error(`\nErro: ${message}`)
  process.exit(1)
}

// Usage: pnpm run certificate [--config wrangler.sport-fit.jsonc] <file.pfx>
// Each company has its own config file, so secrets always go to that company's Worker.
const args = process.argv.slice(2)
let configFile = 'wrangler.jsonc'
const positional = []
for (let index = 0; index < args.length; index++) {
  const arg = args[index]
  if (arg === '--config') {
    configFile = args[++index] ?? ''
    if (!configFile) fail('--config precisa do caminho do arquivo do Wrangler.')
  } else if (arg?.startsWith('--config=')) {
    configFile = arg.slice('--config='.length)
  } else if (arg && arg !== '--') {
    positional.push(arg)
  }
}
const [file] = positional
if (!file) fail('informe o arquivo: pnpm run certificate [--config wrangler.sport-fit.jsonc] <arquivo.pfx>')
const configPath = resolve(ROOT, configFile)
const issuerCnpj = (() => {
  try {
    const config = unstable_readConfig({ config: configPath })
    return String(config.vars?.ISSUER_CNPJ ?? '').replace(/\D/g, '')
  } catch (error) {
    return fail(`não foi possível ler ${configFile}: ${error.message}`)
  }
})()
if (!issuerCnpj) fail(`configure ISSUER_CNPJ em ${configFile} antes de enviar o certificado.`)
console.log(`Emissor de destino: ${configFile} (CNPJ ${issuerCnpj})`)

/** Reads a line from the terminal without showing it. */
const askHidden = (question) =>
  new Promise((resolve, reject) => {
    const { stdin, stdout } = process
    if (!stdin.isTTY) return reject(new Error('sem terminal para pedir a senha; defina CERT_PASSWORD'))
    const chars = []
    const finish = (settle) => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
      stdout.write('\n')
      settle()
    }
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') return finish(() => resolve(chars.join('')))
        if (char === '\u0003') return finish(() => reject(new Error('cancelado')))
        if (char === '\u007f' || char === '\b') chars.pop()
        else chars.push(char)
      }
    }
    // Echo goes off before the question shows, so nothing typed right away appears on screen.
    stdin.setRawMode(true)
    stdin.setEncoding('utf8')
    stdin.on('data', onData)
    stdin.resume()
    stdout.write(question)
  })

/** The certificate in the .pfx, opened the way the container's TLS client opens it. */
const openCertificate = (pfx, passphrase) => {
  try {
    const socket = new TLSSocket(null, { isServer: true, secureContext: createSecureContext({ pfx, passphrase }) })
    const certificate = socket.getCertificate()
    socket.destroy()
    return certificate?.subject ? certificate : fail('o arquivo não tem um certificado.')
  } catch (error) {
    return fail(/mac verify failure/i.test(error.message) ? 'senha incorreta.' : `não foi possível abrir o certificado (${error.message}).`)
  }
}

const wrangler = (args, input) => {
  try {
    return execFileSync(process.execPath, [WRANGLER, '--config', configPath, ...args], {
      cwd: ROOT,
      input,
      stdio: [input === undefined ? 'inherit' : 'pipe', 'pipe', 'inherit'],
    }).toString()
  } catch {
    return fail(`o comando \`wrangler ${args.join(' ')}\` falhou (veja a mensagem acima). Você já rodou \`pnpm wrangler login\` e o deploy deste emissor?`)
  }
}

const pfx = (() => {
  try {
    return readFileSync(file)
  } catch {
    return fail(`arquivo não encontrado: ${file}`)
  }
})()
const password = process.env.CERT_PASSWORD ?? (await askHidden('Senha do certificado: ').catch((error) => fail(error.message)))
const certificate = openCertificate(pfx, password)
const expiresAt = new Date(certificate.valid_to)

console.log(`Certificado: ${certificate.subject.CN}`)
console.log(`Válido até: ${expiresAt.toLocaleDateString('pt-BR')}`)
if (expiresAt < new Date()) fail('este certificado está vencido.')

const certificateCnpj = String(certificate.subject.CN ?? '').match(/\d{14}/)?.[0]
if (certificateCnpj && certificateCnpj !== issuerCnpj) {
  fail(`o certificado é do CNPJ ${certificateCnpj}, mas ${configFile} está configurado para o CNPJ ${issuerCnpj}.`)
}
if (!certificateCnpj) {
  console.warn('Atenção: não foi possível identificar o CNPJ no certificado; confira se ele é o e-CNPJ correto.')
} else {
  console.log(`CNPJ do certificado: ${certificateCnpj}`)
}

const base64 = pfx.toString('base64')
const parts = Array.from({ length: Math.ceil(base64.length / PART_SIZE) }, (_, index) => base64.slice(index * PART_SIZE, (index + 1) * PART_SIZE))
const listed = wrangler(['secret', 'list', '--format', 'json'])
const stale = JSON.parse(listed.slice(listed.indexOf('[')))
  .map((secret) => secret.name)
  .filter((name) => Number(name.match(PART_NAME)?.[1] ?? 0) > parts.length)
const secrets = {
  ...Object.fromEntries(parts.map((part, index) => [`CERT_PFX_B64_${index + 1}`, part])),
  CERT_PASSWORD: password,
  ...Object.fromEntries(stale.map((name) => [name, null])),
}

console.log(`\nEnviando o certificado (${parts.length} ${parts.length === 1 ? 'parte' : 'partes'})...`)
console.log(wrangler(['secret', 'bulk'], JSON.stringify(secrets)))
console.log('Pronto. As próximas chamadas já usam este certificado; confira a validade em GET /health (certNotAfter).')
