/*
 * Filename: data_layer.spec.js
 * Description: Unit tests for API endpoints associated with
 *               the data_layer (or data_store) VueX module
 */

import { vi } from 'vitest'

// CORS testing utility requires
import testConfig from './assertedData/test_config.json'
import { VerifyCORSResponse } from './utility/cors_test_utility.js'
const server = testConfig['serverOrigin']
const client = testConfig['clientOrigin']
// const solarData = require('./assertedData/mock_solar_data.json')
// const DB = require('/opt/nodejs/sql-access.js')

const MOCK_REQUEST_EVENT = {
  headers: {
    origin: `${client.scheme}://${client.host}`
  },
  queryStringParameters: {
    id: 9,
    point: 'accumulated_real',
    startDate: 1603854900,
    endDate: 1613618100,
    meterClass: 48
  }
}

// Lambda functions
import { systemtime } from '../app/now.js'
import { data, multiMeterData } from '../app/meter.js'

// The unit tests
describe('Testing data_layer related API endpoints...', () => {
  let response

  it('/systemtime should return valid timestamp (number)', async () => {
    response = await systemtime(MOCK_REQUEST_EVENT)
    expect(isNaN(response.body)).toBe(false)
  })

  it('/systemtime should return proper CORS headers', () => {
    const corsResult = VerifyCORSResponse(response, client, server)
    try {
      expect(corsResult.result).toBe(true)
    } catch {
      throw new Error(corsResult.reason)
    }
  })

  it('/data should return data...', async () => {
    response = await data(MOCK_REQUEST_EVENT)
    const jsonData = JSON.parse(response.body)
    expect(jsonData.length).toBeGreaterThan(5)
  })

  it('/data should return CORS headers...', async () => {
    const corsResult = VerifyCORSResponse(response, client, server)
    try {
      expect(corsResult.result).toBe(true)
    } catch {
      throw new Error(corsResult.reason)
    }
  })

  it('/data should reject a range longer than two years', async () => {
    const tooLong = { ...MOCK_REQUEST_EVENT.queryStringParameters, startDate: 1500000000, endDate: 1600000000 }
    const res = await data({ ...MOCK_REQUEST_EVENT, queryStringParameters: tooLong })
    expect(res.statusCode).toBe(400)
  })

  it('/data should reject startDate after endDate', async () => {
    const backwards = { ...MOCK_REQUEST_EVENT.queryStringParameters, startDate: 1613618100, endDate: 1603854900 }
    const res = await data({ ...MOCK_REQUEST_EVENT, queryStringParameters: backwards })
    expect(res.statusCode).toBe(400)
  })

  it('/data should reject non-numeric parameters', async () => {
    const garbage = { ...MOCK_REQUEST_EVENT.queryStringParameters, id: 'abc' }
    const res = await data({ ...MOCK_REQUEST_EVENT, queryStringParameters: garbage })
    expect(res.statusCode).toBe(400)
  })

  // Pre-2025 frontend builds ask for points their meter class no longer has
  // (accumulated_real on Pacific Power, energy_change on solar). Those were
  // thrown as 500s and set off the energy-MeterData-Errors alarm.
  it('/data should reject a point the meter class does not have', async () => {
    const wrongPoint = { ...MOCK_REQUEST_EVENT.queryStringParameters, point: 'accumulated_real', meterClass: 9990002 }
    const res = await data({ ...MOCK_REQUEST_EVENT, queryStringParameters: wrongPoint })
    expect(res.statusCode).toBe(400)
  })

  it('/data should reject an unknown meter class', async () => {
    const unknownClass = { ...MOCK_REQUEST_EVENT.queryStringParameters, point: 'cubic_feet', meterClass: 1 }
    const res = await data({ ...MOCK_REQUEST_EVENT, queryStringParameters: unknownClass })
    expect(res.statusCode).toBe(400)
  })

  it('/data should reject a missing point', async () => {
    const noPoint = { ...MOCK_REQUEST_EVENT.queryStringParameters }
    delete noPoint.point
    const res = await data({ ...MOCK_REQUEST_EVENT, queryStringParameters: noPoint })
    expect(res.statusCode).toBe(400)
  })

  it('/data should reject a request with no query string', async () => {
    const res = await data({ ...MOCK_REQUEST_EVENT, queryStringParameters: null })
    expect(res.statusCode).toBe(400)
  })

  it('/data should log the Origin, Referer and X-Forwarded-For headers', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await data({
        ...MOCK_REQUEST_EVENT,
        headers: {
          ...MOCK_REQUEST_EVENT.headers,
          Referer: 'http://localhost:8080/#/map',
          'X-Forwarded-For': '203.0.113.7, 130.176.0.1'
        }
      })
      const [, logged] = log.mock.calls.find(([label]) => label === 'data request')
      expect(JSON.parse(logged)).toMatchObject({
        origin: MOCK_REQUEST_EVENT.headers.origin,
        referer: 'http://localhost:8080/#/map',
        forwardedFor: '203.0.113.7, 130.176.0.1'
      })
    } finally {
      log.mockRestore()
    }
  })

  it('/data should log the original client address from X-Forwarded-For', async () => {
    const log = vi.spyOn(console, 'log')
    const garbage = { ...MOCK_REQUEST_EVENT.queryStringParameters, id: 'abc' }
    await data({
      ...MOCK_REQUEST_EVENT,
      headers: { ...MOCK_REQUEST_EVENT.headers, 'X-Forwarded-For': '203.0.113.7, 35.90.133.230' },
      requestContext: { identity: { sourceIp: '35.90.133.230', userAgent: 'test-agent' } },
      queryStringParameters: garbage
    })
    const [, logged] = log.mock.calls.find(([label]) => label === 'data request')
    expect(JSON.parse(logged)).toMatchObject({
      sourceIp: '35.90.133.230',
      forwardedFor: '203.0.113.7, 35.90.133.230',
      userAgent: 'test-agent'
    })
  })

  it('/multiMeterData should return data for multiple metres...', async () => {
    /*
      Ok, assume a batch request involves the same point & meter class
      {
        point,
        meterClass,
        datasets [{
          id,
          startDate,
          endDate
        }]
      }
    */
    const multiMeterRequests = {
      headers: {
        ...MOCK_REQUEST_EVENT.headers
      },
      body: JSON.stringify({
        point: 'accumulated_real',
        meterClass: 5,
        datasets: [
          { id: 92, startDate: 1641684600, endDate: 1642207500 },
          { id: 93, startDate: 1641684600, endDate: 1642207500 }
        ]
      })
    }
    response = await multiMeterData(multiMeterRequests)
    const jsonData = JSON.parse(response.body)
    // Response should be of type:
    /*
    {
      data: [{
        id: <id>,
        readings: [{time, reading}]
      },...]
    }
    */
    expect(jsonData['data'].length).toBe(2)
    expect(jsonData['data'][0]['readings'].length).toBeGreaterThan(10)
    expect(jsonData['data'][1]['readings'].length).toBeGreaterThan(10)
  })

  it('/multiMeterData should reject a point the meter class does not have', async () => {
    const res = await multiMeterData({
      headers: { ...MOCK_REQUEST_EVENT.headers },
      body: JSON.stringify({
        point: 'accumulated_real',
        meterClass: 9990002,
        datasets: [{ id: 92, startDate: 1641684600, endDate: 1642207500 }]
      })
    })
    expect(res.statusCode).toBe(400)
  })

  // TODO maybe: fix solar meter upload test below
  /*
  const meter_id = 'M' + '007c9349-72ba-450c-aa1f-4e5a77b68f79'.replace(/-/g, 'M')
  it('mock solar data upload...', async () => {
    process.env.ACQUISUITE_PASS = 'test_pwd'
    // Have to make meter_id acceptable for SQL commands
    const mockRequest = {
      headers: {
        ...MOCK_REQUEST_EVENT.headers
      },
      body: JSON.stringify({
        id: meter_id,
        body: solarData,
        pwd: process.env.ACQUISUITE_PASS,
        type: 'solar'
      })
    }
    // Check that we can upload data
    let response = await MeterData.upload(mockRequest, undefined)
    expect(response.statusCode).toBe(200)
    // Check that data was written
    let energy_data = await DB.query('SELECT * from ' + meter_id)
    expect(energy_data.length).toBe(solarData.length)
    // Check that meter was added to Meters table
    const [{ 'id': meter_normalized_id }] = await DB.query('SELECT id FROM meters WHERE name = ?;', [meter_id])

    // Check that we can GET data
    const mockReadRequest = {
      headers: {
        origin: `${client.scheme}://${client.host}`
      },
      queryStringParameters: {
        'id': meter_normalized_id,
        'point': 'total_energy',
        'startDate': 1627974000,
        'endDate': 1627976700,
        'meterClass': 9990001
      }
    }
    let EnergyResponse = await MeterData.data(mockReadRequest)
    const meter_data = JSON.parse(EnergyResponse.body)
    expect(meter_data.length).toBe(solarData.length)
    expect(meter_data[0]['total_energy']).toBe(3665740)
    // Make sure batch route works too
    const multiMeterRequests = {
      headers: {
        ...MOCK_REQUEST_EVENT.headers
      },
      body: JSON.stringify({
        point: 'total_energy',
        meterClass: 9990001,
        datasets: [
          { id: meter_normalized_id, startDate: 1627974000, endDate: 1627976700 }
        ]
      })
    }

    response = await MeterData.multiMeterData(multiMeterRequests)
    const jsonData = JSON.parse(response.body)
    console.log(jsonData)
    expect(jsonData['data'][0]['readings'].length).toBe(solarData.length)
    expect(jsonData['data'][0]['readings'][0]['reading']).toBe(3665740)
  })
  */
})
