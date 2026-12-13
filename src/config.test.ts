import { describe, expect, it } from 'vitest'
import { configFrom, configProblems, type IssuerVars } from './config'

const vars = (overrides: Partial<IssuerVars> = {}): IssuerVars => ({
  NFSE_ENVIRONMENT: 'restricted',
  ISSUER_CNPJ: '11.222.333/0001-81',
  ISSUER_CITY_CODE: '3550308',
  ISSUER_MUNICIPAL_SUBSCRIPTION: '',
  ISSUER_SIMPLES_OPTION: '3',
  ISSUER_SIMPLES_APURATION: '1',
  ISSUER_SIMPLES_TOTAL_TAX_PERCENT: '6.00',
  DPS_SERIES: '1',
  IBSCBS_FIN_NFSE: '',
  IBSCBS_IND_FINAL: '',
  IBSCBS_IND_OP: '',
  IBSCBS_IND_DEST: '',
  IBSCBS_CST: '',
  IBSCBS_CLASS_TRIB: '',
  ...overrides,
})

const names = (problems: string[]): string[] => problems.map((problem) => problem.split(':')[0] ?? '')

describe('configProblems', () => {
  it('accepts a complete ME/EPP configuration', () => {
    expect(configProblems(vars())).toEqual([])
  })

  it('lists what a fresh install still has to fill in', () => {
    const fresh = vars({ ISSUER_CNPJ: '', ISSUER_CITY_CODE: '', ISSUER_SIMPLES_OPTION: '', ISSUER_SIMPLES_TOTAL_TAX_PERCENT: '' })
    expect(names(configProblems(fresh))).toEqual(['ISSUER_CNPJ', 'ISSUER_CITY_CODE', 'ISSUER_SIMPLES_OPTION'])
  })

  it('asks ME/EPP for the Simples rate in the layout format', () => {
    expect(names(configProblems(vars({ ISSUER_SIMPLES_TOTAL_TAX_PERCENT: '15,50' })))).toEqual(['ISSUER_SIMPLES_TOTAL_TAX_PERCENT'])
    expect(names(configProblems(vars({ ISSUER_SIMPLES_TOTAL_TAX_PERCENT: '' })))).toEqual(['ISSUER_SIMPLES_TOTAL_TAX_PERCENT'])
    expect(configProblems(vars({ ISSUER_SIMPLES_TOTAL_TAX_PERCENT: '15.50' }))).toEqual([])
  })

  it('does not ask MEI or non-opted-in issuers for the Simples fields', () => {
    for (const option of ['1', '2']) {
      expect(configProblems(vars({ ISSUER_SIMPLES_OPTION: option, ISSUER_SIMPLES_APURATION: '', ISSUER_SIMPLES_TOTAL_TAX_PERCENT: '' }))).toEqual([])
    }
  })

  it('accepts only the two government environments', () => {
    expect(names(configProblems(vars({ NFSE_ENVIRONMENT: 'homologacao' })))).toEqual(['NFSE_ENVIRONMENT'])
    expect(names(configProblems(vars({ NFSE_ENVIRONMENT: 'toString' })))).toEqual(['NFSE_ENVIRONMENT'])
  })

  it('checks the city code and the series', () => {
    expect(names(configProblems(vars({ ISSUER_CITY_CODE: '355030', DPS_SERIES: '123456' })))).toEqual(['ISSUER_CITY_CODE', 'DPS_SERIES'])
  })
})

describe('configFrom', () => {
  it('builds the issuer and leaves empty optional fields out', () => {
    expect(configFrom(vars({ ISSUER_SIMPLES_OPTION: '1', ISSUER_SIMPLES_APURATION: '', ISSUER_SIMPLES_TOTAL_TAX_PERCENT: '' }))).toEqual({
      environment: 'restricted',
      series: '1',
      issuer: {
        cnpj: '11.222.333/0001-81',
        cityCode: '3550308',
        municipalSubscription: undefined,
        simplesNacionalOption: '1',
        simplesNacionalApuration: undefined,
        simplesNacionalTotalTaxPercent: undefined,
      },
    })
  })

  it('refuses incomplete vars with a 500 that names them', () => {
    expect(() => configFrom(vars({ ISSUER_CNPJ: '' }))).toThrow(expect.objectContaining({ status: 500, message: expect.stringMatching(/ISSUER_CNPJ/) }))
  })
})

describe('configFrom IBSCBS', () => {
  const withIbsCbs = (overrides: Partial<IssuerVars> = {}) =>
    vars({ IBSCBS_FIN_NFSE: '0', IBSCBS_IND_FINAL: '1', IBSCBS_IND_OP: '030101', IBSCBS_IND_DEST: '0', IBSCBS_CST: '200', IBSCBS_CLASS_TRIB: '200041', ...overrides })

  it('builds ibsCbs when all six IBSCBS vars are set', () => {
    expect(configFrom(withIbsCbs()).ibsCbs).toEqual({ finNFSe: '0', indFinal: '1', cIndOp: '030101', indDest: '0', cst: '200', cClassTrib: '200041' })
  })

  it('omits ibsCbs when all IBSCBS vars are empty', () => {
    expect(configFrom(vars()).ibsCbs).toBeUndefined()
  })

  it('omits indFinal when IBSCBS_IND_FINAL is empty', () => {
    expect(configFrom(withIbsCbs({ IBSCBS_IND_FINAL: '' })).ibsCbs).not.toHaveProperty('indFinal')
  })

  it('reports invalid IBSCBS values in configProblems', () => {
    const names = (problems: string[]): string[] => problems.map((p) => p.split(':')[0] ?? '')
    expect(names(configProblems(withIbsCbs({ IBSCBS_FIN_NFSE: '1' })))).toContain('IBSCBS_FIN_NFSE')
    expect(names(configProblems(withIbsCbs({ IBSCBS_IND_FINAL: '2' })))).toContain('IBSCBS_IND_FINAL')
    expect(names(configProblems(withIbsCbs({ IBSCBS_IND_OP: '03010' })))).toContain('IBSCBS_IND_OP')
    expect(names(configProblems(withIbsCbs({ IBSCBS_IND_DEST: '2' })))).toContain('IBSCBS_IND_DEST')
    expect(names(configProblems(withIbsCbs({ IBSCBS_CST: '20' })))).toContain('IBSCBS_CST')
    expect(names(configProblems(withIbsCbs({ IBSCBS_CLASS_TRIB: '20004' })))).toContain('IBSCBS_CLASS_TRIB')
  })
})
