import CandyModel from '@/models/candy.model';
import InventoryModel from '@/models/inventory.model';
import OrderModel from '@/models/order.model';
import { Status } from '@/utils/types/order';

export const TREND_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
// Money from these orders was, or is being, given back.
const NOT_A_SALE = [Status.Cancelled, Status.RefundPending, Status.Refunded];

export interface SalesRow {
  candy: string;
  name: string;
  unitsSold: number;
  revenue: number;
  onHand: number;
  // Units sold on each of the last 30 days (UTC), oldest first, whatever date range was asked for.
  daily: number[];
}

// Whole UTC days: `to` includes that day.
const createdBetween = ({ from, to }: { from?: string | null; to?: string | null }) => {
  const range: { $gte?: Date; $lt?: Date } = {};
  if (from) range.$gte = new Date(`${from}T00:00:00.000Z`);
  if (to) range.$lt = new Date(new Date(`${to}T00:00:00.000Z`).getTime() + DAY_MS);
  return Object.keys(range).length > 0 ? { createdAt: range } : {};
};

// One row for every candy the vendor owns, including those that sold nothing.
export const vendorSales = async (vendorId: string, period: { from?: string | null; to?: string | null }, now = new Date()): Promise<SalesRow[]> => {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const days = Array.from({ length: TREND_DAYS }, (_, i) => new Date(today.getTime() - (TREND_DAYS - 1 - i) * DAY_MS).toISOString().slice(0, 10));
  const ownItems = [{ $unwind: '$items' }, { $match: { 'items.vendorId': vendorId } }];

  const [[figures], inventory] = await Promise.all([
    OrderModel.aggregate<{
      totals: { _id: string; name: string; unitsSold: number; revenue: number }[];
      trend: { _id: { candy: string; day: string }; units: number }[];
    }>([
      { $match: { 'items.vendorId': vendorId, status: { $nin: NOT_A_SALE } } },
      {
        $facet: {
          totals: [
            { $match: createdBetween(period) },
            ...ownItems,
            {
              $group: {
                _id: '$items.candy',
                name: { $first: '$items.name' },
                unitsSold: { $sum: '$items.qty' },
                revenue: { $sum: { $multiply: ['$items.price', '$items.qty'] } },
              },
            },
          ],
          trend: [
            { $match: { createdAt: { $gte: new Date(`${days[0]}T00:00:00.000Z`) } } },
            ...ownItems,
            {
              $group: {
                _id: { candy: '$items.candy', day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } } },
                units: { $sum: '$items.qty' },
              },
            },
          ],
        },
      },
    ]),
    InventoryModel.find({ vendorId }),
  ]);

  const candyIds = [...new Set([...inventory.map(i => i.candyId), ...figures.totals.map(t => t._id)])];
  const candies = await CandyModel.find({ appId: { $in: candyIds } });

  return candyIds
    .map(candyId => {
      const total = figures.totals.find(t => t._id === candyId);
      return {
        candy: candyId,
        name: candies.find(c => c.appId === candyId)?.name ?? total?.name ?? candyId,
        unitsSold: total?.unitsSold ?? 0,
        revenue: Math.round((total?.revenue ?? 0) * 100) / 100,
        onHand: inventory.find(i => i.candyId === candyId)?.onHand ?? 0,
        daily: days.map(day => figures.trend.find(t => t._id.candy === candyId && t._id.day === day)?.units ?? 0),
      };
    })
    .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));
};
