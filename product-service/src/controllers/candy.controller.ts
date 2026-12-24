import { NextFunction, Request, Response } from 'express';
import mongoose, { ClientSession, Model } from 'mongoose';
import CandyModel from '@/models/candy.model';
import { z } from 'zod';
import { candyByIdSchema, candySchema, candyUpdateSchema, paginatedCandyFetchSchema } from '@/utils/schemas/candy';
import { RequestWithUser } from '@/interfaces/auth.interface';
import { HttpException } from '@/exceptions/HttpException';
import { v4 as uuidv4 } from 'uuid';
import { publishCandy } from '@/lib/candy-events';
import { wakeOutboxRelay } from '@/workers/outbox-relay';
import { UserModel } from '@/models/user.model';
import { invalidateCandy, loadCandy } from '@/utils/candy-cache';
import { NEWEST_FIRST, pageSize, paginate } from '@/utils/pagination';
import { candyFilter } from '@/utils/candy-filter';

// Runs the candy change and its outbox row as one: both commit or neither does.
const inTransaction = async <T>(work: (session: ClientSession) => Promise<T>): Promise<T> => {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
};

// Duplicate key on the unique name index. It becomes a 409; anything else is passed on as it is.
const nameTaken = (error: unknown): unknown => {
  const { code, keyPattern } = (error ?? {}) as { code?: number; keyPattern?: Record<string, unknown> };
  return code === 11000 && keyPattern?.name ? new HttpException(409, 'A candy with this name already exists') : error;
};

export class CandyController {
  public all = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { page, limit, cursor }: z.infer<typeof paginatedCandyFetchSchema> = req.query;
      const filter = candyFilter(req.query);
      if (!page) {
        res.send(await paginate(CandyModel as unknown as Model<unknown>, filter, { cursor, limit }, 'vendor'));
        return;
      }

      // Deprecated: page numbers, kept for one release so older clients keep working.
      const pageNum = parseInt(page);
      const limitNum = pageSize(limit);
      const candies = await CandyModel.find(filter)
        .sort(NEWEST_FIRST)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum + 1)
        .populate('vendor');

      res.send({
        hasMore: candies.length === limitNum + 1,
        candies: candies.slice(0, limitNum),
      });
    } catch (error) {
      next(error);
    }
  };

  public oneById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id }: z.infer<typeof candyByIdSchema> = req.params;
      const candy = await loadCandy(id);
      if (!candy) {
        res.status(404).send({ message: 'Candy not found' });
        return;
      }
      res.send(candy);
    } catch (error) {
      next(error);
    }
  };

  public update = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { name, description, price, photo }: z.infer<typeof candyUpdateSchema> = req.body;
      const { id } = req.params;

      const vendorId = req.user._id;

      const foundCandy = await CandyModel.findById(id);

      if (!foundCandy) {
        return next(new HttpException(404, 'Candy does not exist'));
      }
      console.log(foundCandy.vendor.toString());
      console.log(vendorId.toString());

      if (foundCandy.vendor.toString() !== vendorId.toString()) {
        // If the vendor doesn't match, respond with a 403 Forbidden error (Unauthorized)
        return next(new HttpException(403, 'Unauthorized'));
      }

      // Reads leave publicId out, so an edit that keeps its picture sends the url back alone. Writing that
      // would erase the stored publicId.
      const newPhoto = photo?.url && (photo.publicId || photo.url !== foundCandy.photo.url) ? photo : undefined;
      const changes = { name, price, description, ...(newPhoto && { photo: newPhoto }) };

      const candy = await inTransaction(async session => {
        const updated = await CandyModel.findByIdAndUpdate(id, changes, { new: true, session }).select('+photo.publicId');
        if (updated) await publishCandy(updated, req.user.appId, session);
        return updated;
      });
      if (!candy) {
        return next(new HttpException(404, 'Candy does not exist'));
      }
      wakeOutboxRelay();

      // Only after the commit: a read before it would cache the old candy again.
      await invalidateCandy(id).catch(error => console.error('Error invalidating candy cache:', error));

      const { publicId, ...shownPhoto } = candy.toObject().photo;
      res.send({ ...candy.toObject(), photo: shownPhoto });
    } catch (error) {
      next(nameTaken(error));
    }
  };
  public create = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { name, description, price, photo }: z.infer<typeof candySchema> = req.body;

      const vendorId = req.user._id;

      const appId = uuidv4();
      const candy = await inTransaction(async session => {
        // With a session, create() needs an array or the session is ignored.
        const [created] = await CandyModel.create([{ name, price, description, vendor: vendorId, photo, appId }], { session });
        await publishCandy(created, req.user.appId, session);
        return created;
      });
      wakeOutboxRelay();

      res.send(candy);
    } catch (error) {
      next(nameTaken(error));
    }
  };

  public vendor = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { page, limit, cursor }: z.infer<typeof paginatedCandyFetchSchema> = req.query;
      if (!page) {
        res.send(await paginate(CandyModel as unknown as Model<unknown>, { vendor: req.user._id }, { cursor, limit }));
        return;
      }

      // Deprecated: page numbers.
      const pageNum = parseInt(page);
      const limitNum = pageSize(limit);
      const candies = await CandyModel.find({ vendor: req.user._id })
        .sort(NEWEST_FIRST)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum + 1);

      res.send({
        hasMore: candies.length === limitNum + 1,
        candies: candies.slice(0, limitNum),
      });
    } catch (error) {
      next(error);
    }
  };
}
