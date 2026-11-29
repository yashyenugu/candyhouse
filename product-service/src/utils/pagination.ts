import { Model, Types } from 'mongoose';
import { HttpException } from '@/exceptions/HttpException';

// Keyset (cursor) pagination, newest first. A cursor names the last row of a page, so the next page
// costs the same however deep it is, and rows added meanwhile cannot shift it.

const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 100;

interface Position {
  createdAt: Date | null;
  _id: Types.ObjectId;
}

export const encodeCursor = (row: { createdAt?: Date | null; _id: unknown }): string =>
  Buffer.from(JSON.stringify({ createdAt: row.createdAt ?? null, _id: String(row._id) })).toString('base64url');

export const decodeCursor = (cursor: string): Position => {
  try {
    const { createdAt, _id } = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const date = createdAt === null ? null : new Date(createdAt);
    if (typeof _id === 'string' && /^[a-f0-9]{24}$/i.test(_id) && (date === null || !Number.isNaN(date.getTime()))) {
      return { createdAt: date, _id: new Types.ObjectId(_id) };
    }
  } catch {
    // Reported below.
  }
  throw new HttpException(400, 'Invalid cursor');
};

export const pageSize = (limit?: string | number | null): number => Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(limit)) || DEFAULT_LIMIT));

// Everything that sorts after the position. Rows without createdAt (older data) come last.
export const afterPosition = ({ createdAt, _id }: Position) =>
  createdAt === null
    ? { createdAt: null, _id: { $lt: _id } }
    : { $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: _id } }, { createdAt: null }] };

export const NEWEST_FIRST = { createdAt: -1, _id: -1 } as const;

export const paginate = async <T = any>(
  model: Model<any>,
  filter: Record<string, unknown>,
  { cursor, limit }: { cursor?: string | null; limit?: string | number | null },
  populate?: string,
): Promise<{ items: T[]; nextCursor: string | null }> => {
  const size = pageSize(limit);
  const query = model.find(cursor ? { $and: [filter, afterPosition(decodeCursor(cursor))] } : filter);
  query.sort(NEWEST_FIRST).limit(size + 1);
  if (populate) query.populate(populate);

  // One row more than asked tells whether there is a next page.
  const rows = (await query) as any[];
  const items = rows.slice(0, size);
  return { items, nextCursor: rows.length > size ? encodeCursor(items[items.length - 1]) : null };
};
