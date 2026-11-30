import ShipmentModel from '@/models/shipment.model';
import { api, signInAs } from './helpers/shipment-api';
import { clearStockDb, connectStockDb, disconnectStockDb, onHandOf, seedStockedCandy } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  await clearStockDb();
  await seedStockedCandy('mint', 0, 'vendor-1');
  await seedStockedCandy('toffee', 0, 'vendor-2');
});

const create = async (token: string, body: object) => api().post('/shipments').set('Authorization', token).send(body);

describe('POST /shipments', () => {
  it('lets a vendor declare a shipment of their own candy, without moving stock', async () => {
    const res = await create(await signInAs('vendor-1', 'vendor'), { candyId: 'mint', expectedQty: 200 });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ candyId: 'mint', vendorId: 'vendor-1', expectedQty: 200, status: 'pending' });
    expect(await onHandOf('mint')).toBe(0);
  });

  it("refuses another vendor's candy and an unknown candy", async () => {
    const token = await signInAs('vendor-1', 'vendor');

    expect((await create(token, { candyId: 'toffee', expectedQty: 5 })).status).toBe(404);
    expect((await create(token, { candyId: 'nope', expectedQty: 5 })).status).toBe(404);
    expect(await ShipmentModel.countDocuments()).toBe(0);
  });

  it.each([0, -1, 1.5, '5', undefined])('rejects an expected quantity of %p', async expectedQty => {
    const res = await create(await signInAs('vendor-1', 'vendor'), { candyId: 'mint', expectedQty });

    expect(res.status).toBe(400);
  });

  it('takes the vendor from the token, not the body', async () => {
    const res = await create(await signInAs('vendor-1', 'vendor'), { candyId: 'mint', expectedQty: 1, vendorId: 'vendor-2', status: 'received' });

    expect(res.body).toMatchObject({ vendorId: 'vendor-1', status: 'pending' });
  });
});
