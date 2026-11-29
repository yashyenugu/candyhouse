import ShipmentModel from '@/models/shipment.model';
import { api, signInAs } from './helpers/shipment-api';
import { clearStockDb, connectStockDb, disconnectStockDb, onHandOf, seedStockedCandy } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));

let mine: string;
let theirs: string;

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  await clearStockDb();
  await seedStockedCandy('mint', 0, 'vendor-1');
  await seedStockedCandy('toffee', 0, 'vendor-2');
  mine = String((await ShipmentModel.create({ candyId: 'mint', vendorId: 'vendor-1', expectedQty: 5 }))._id);
  theirs = String((await ShipmentModel.create({ candyId: 'toffee', vendorId: 'vendor-2', expectedQty: 7, status: 'rejected' }))._id);
});

const get = (url: string, token: string) => api().get(url).set('Authorization', token);

describe('shipment access', () => {
  it.each(['vendor', 'user'] as const)('does not let a %s receive or reject', async role => {
    const token = await signInAs(role === 'vendor' ? 'vendor-1' : 'buyer-1', role);

    for (const action of ['receive', 'reject']) {
      const res = await api().post(`/shipments/${mine}/${action}`).set('Authorization', token).send({ receivedQty: 5, notes: 'x' });
      expect(res.status).toBe(401);
    }
    expect((await ShipmentModel.findById(mine))?.status).toBe('pending');
    expect(await onHandOf('mint')).toBe(0);
  });

  it('refuses callers without a token, and customers entirely', async () => {
    expect((await api().get('/shipments')).status).toBe(401);
    expect((await get('/shipments', await signInAs('buyer-1', 'user'))).status).toBe(401);
  });

  it('shows vendors only their own shipments', async () => {
    const token = await signInAs('vendor-1', 'vendor');

    const list = await get('/shipments', token);

    expect(list.body.items).toEqual([expect.objectContaining({ _id: mine, candyName: 'mint' })]);
    expect((await get(`/shipments/${mine}`, token)).status).toBe(200);
    expect((await get(`/shipments/${theirs}`, token)).status).toBe(404);
  });

  it('shows an admin everything, filterable by status and paged', async () => {
    const token = await signInAs('admin-1', 'admin');

    expect((await get('/shipments', token)).body.items).toHaveLength(2);
    expect((await get('/shipments?status=pending', token)).body.items).toEqual([expect.objectContaining({ _id: mine })]);
    const firstPage = await get('/shipments?limit=1', token);
    expect(firstPage.body.nextCursor).toEqual(expect.any(String));
    const secondPage = await get(`/shipments?limit=1&cursor=${firstPage.body.nextCursor}`, token);
    expect(secondPage.body).toMatchObject({ items: [expect.objectContaining({ _id: mine })], nextCursor: null });
    expect((await get('/shipments?status=bogus', token)).status).toBe(400);
  });
});
