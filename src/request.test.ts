import { describe, expect, it } from 'vitest'
import { parseIssueRequest } from './request'

const address = { country: 'us', postalCode: '94105', city: 'San Francisco', region: 'CA', street: 'Market St', number: '1' }
const brazilianAddress = { cityCode: '4316907', postalCode: '97110-580', street: 'Rua Pedro Américo', number: '384', complement: 'Sala 2', district: 'Camobi' }
const base = { id: 'sale-1', serviceCode: '010101', nbsCode: '115022000', description: 'Software development', valueCents: 10000 }
const exportInfo = { resultCountry: 'us', currency: '220', foreignValueCents: 1800 }
const ibsCbs = { finNFSe: '0', indFinal: '1', cIndOp: '100301', indDest: '0', cst: '000', cClassTrib: '000001' }

describe('parseIssueRequest', () => {
  it('accepts a Brazilian taker address, required by some operation indicators', () => {
    expect(parseIssueRequest({ ...base, taker: { taxId: '123.456.789-09', name: 'Maria', address: brazilianAddress } })).toMatchObject({
      taker: {
        taxId: '12345678909',
        name: 'Maria',
        address: { cityCode: '4316907', postalCode: '97110580', street: 'Rua Pedro Américo', number: '384', complement: 'Sala 2', district: 'Camobi' },
      },
    })
  })

  it('accepts the IBS/CBS classification of a specific operation', () => {
    expect(parseIssueRequest({ ...base, ibsCbs })).toMatchObject({ ibsCbs })
    const { indFinal: _indFinal, ...withoutIndFinal } = ibsCbs
    expect(parseIssueRequest({ ...base, ibsCbs: withoutIndFinal })).toMatchObject({ ibsCbs: withoutIndFinal })
  })

  it('accepts an export to a taker abroad, upper-casing the countries', () => {
    const request = parseIssueRequest({ ...base, taker: { name: 'Acme', abroad: { nif: '12-3456789', address } }, export: exportInfo })
    expect(request).toEqual({
      ...base,
      competence: undefined,
      taker: { name: 'Acme', abroad: { nif: '12-3456789', address: { ...address, country: 'US' } } },
      export: { resultCountry: 'US', currency: '220', foreignValueCents: 1800 },
    })
  })

  it('accepts a taker abroad without NIF nor address, with a phone', () => {
    const request = parseIssueRequest({ ...base, taker: { name: 'Acme', phone: '(63) 98418-5192', abroad: { noNifReason: '2' } }, export: exportInfo })
    expect(request).toMatchObject({ taker: { name: 'Acme', phone: '63984185192', abroad: { noNifReason: '2' } } })
  })

  it('accepts an export to a taker in Brazil whose result is abroad', () => {
    expect(parseIssueRequest({ ...base, taker: { taxId: '12345678909', name: 'Maria' }, export: exportInfo })).toMatchObject({ export: { resultCountry: 'US' } })
  })

  it('accepts the nota to replace, by id or access key, defaulting the reason code to 99', () => {
    const reason = 'Correção da moeda do serviço'
    expect(parseIssueRequest({ ...base, replaces: { id: 'sale-0', reason: ` ${reason} ` } })).toMatchObject({ replaces: { id: 'sale-0', reasonCode: '99', reason } })
    expect(parseIssueRequest({ ...base, replaces: { accessKey: '1'.repeat(50), reasonCode: '05' } })).toMatchObject({ replaces: { accessKey: '1'.repeat(50), reasonCode: '05' } })
  })

  it.each([
    [{ replaces: {} }, 'replaces: id or accessKey, one of the two'],
    [{ replaces: { id: 'a', accessKey: '1'.repeat(50) } }, 'replaces: id or accessKey, one of the two'],
    [{ replaces: { accessKey: '123' } }, 'replaces.accessKey: the 50-digit access key'],
    [{ replaces: { id: 'a', reasonCode: '06' } }, 'replaces.reasonCode: "01" to "05" or "99"'],
    [{ replaces: { id: 'a' } }, 'replaces.reason: required with reasonCode "99"'],
    [{ replaces: { id: 'a', reasonCode: '01', reason: 'curta' } }, 'replaces.reason: 15 to 255 characters'],
    [{ taker: { name: 'Acme', abroad: { nif: '1', address } } }, 'export: required for a taker abroad'],
    [{ nbsCode: undefined, export: exportInfo }, 'nbsCode: required for an export of services'],
    [{ taker: { name: 'Acme', abroad: { address } }, export: exportInfo }, 'taker.abroad: nif or noNifReason, one of the two'],
    [{ taker: { name: 'Acme', abroad: { nif: '1' } }, export: exportInfo }, 'taker.abroad.address: required with a nif'],
    [{ taker: { name: 'Acme', phone: '12', abroad: { noNifReason: '2' } }, export: exportInfo }, 'taker.phone: 6 to 20 digits'],
    [{ taker: { name: 'Acme', abroad: { nif: '1', noNifReason: '1', address } }, export: exportInfo }, 'taker.abroad: nif or noNifReason, one of the two'],
    [{ taker: { name: 'Acme', abroad: { noNifReason: '0', address } }, export: exportInfo }, 'taker.abroad.noNifReason: "1" (exempt) or "2" (not required)'],
    [{ taker: { name: 'Acme', taxId: '12345678909', address: brazilianAddress, abroad: { noNifReason: '2' } }, export: exportInfo }, 'taker: taxId or abroad, not both'],
    [{ taker: { name: 'Acme', abroad: { noNifReason: '2' }, address: brazilianAddress }, export: exportInfo }, 'taker: address cannot be used with abroad'],
    [{ taker: { name: 'Maria', taxId: '12345678909', address: { ...brazilianAddress, cityCode: '123' } } }, 'taker.address.cityCode: the 7-digit IBGE city code'],
    [{ taker: { name: 'Maria', taxId: '12345678909', address: { ...brazilianAddress, postalCode: '123' } } }, 'taker.address.postalCode: the 8-digit CEP'],
    [{ taker: { name: 'Maria', taxId: '12345678909', address: { ...brazilianAddress, street: '' } } }, 'taker.address.street: up to 255 characters'],
    [{ taker: { name: 'Maria', taxId: '12345678909', address: { ...brazilianAddress, district: '' } } }, 'taker.address.district: up to 60 characters'],
    [{ taker: { name: 'Acme', abroad: { nif: '1', address: { ...address, country: 'BR' } } }, export: exportInfo }, 'taker.abroad.address.country: ISO 3166 alpha-2 code, not BR'],
    [{ taker: { name: 'Acme', abroad: { nif: '1', address: { ...address, region: '' } } }, export: exportInfo }, 'taker.abroad.address.region: up to 60 characters'],
    [{ ibsCbs: null }, 'ibsCbs: an object'],
    [{ ibsCbs: { ...ibsCbs, finNFSe: '1' } }, 'ibsCbs.finNFSe: must be "0" (regular NFS-e)'],
    [{ ibsCbs: { ...ibsCbs, indFinal: '2' } }, 'ibsCbs.indFinal: "0" or "1"'],
    [{ ibsCbs: { ...ibsCbs, cIndOp: '10030' } }, 'ibsCbs.cIndOp: the 6-digit operation indicator'],
    [{ ibsCbs: { ...ibsCbs, indDest: '2' } }, 'ibsCbs.indDest: "0" or "1"'],
    [{ ibsCbs: { ...ibsCbs, cst: '00' } }, 'ibsCbs.cst: the 3-digit CST'],
    [{ ibsCbs: { ...ibsCbs, cClassTrib: '00001' } }, 'ibsCbs.cClassTrib: the 6-digit tax classification'],
    [{ export: { ...exportInfo, resultCountry: 'BR' } }, 'export.resultCountry: ISO 3166 alpha-2 code, not BR'],
    [{ export: { ...exportInfo, currency: 'USD' } }, 'export.currency: the 3-digit BACEN currency code, e.g. "220" for US dollar'],
    [{ export: { ...exportInfo, foreignValueCents: 18.5 } }, 'export.foreignValueCents: a positive integer'],
    [{ export: { ...exportInfo, mode: '0' } }, 'export.mode: "1" to "4"'],
    [{ export: { ...exportInfo, issuerSupport: '00' } }, 'export.issuerSupport: "01" to "08"'],
    [{ export: { ...exportInfo, takerSupport: '27' } }, 'export.takerSupport: "01" to "26"'],
  ])('rejects %j', (overrides, message) => {
    expect(parseIssueRequest({ ...base, ...overrides })).toBe(message)
  })
})
