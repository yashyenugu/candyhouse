import { NextFunction, Request, Response } from 'express';
import { Model } from 'mongoose';
import CandyModel from '@/models/candy.model';
import { z } from 'zod';
import { candyByIdSchema, candySchema, candyUpdateSchema, paginatedCandyFetchSchema } from '@/utils/schemas/candy';
import { RequestWithUser } from '@/interfaces/auth.interface';
import { HttpException } from '@/exceptions/HttpException';
import { v4 as uuidv4 } from 'uuid';
import { publishCandy } from '@/lib/candy-events';
import { UserModel } from '@/models/user.model';
import { invalidateCandy, loadCandy } from '@/utils/candy-cache';
import { NEWEST_FIRST, pageSize, paginate } from '@/utils/pagination';
import { candyFilter } from '@/utils/candy-filter';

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

      const candy = await CandyModel.findByIdAndUpdate(id, changes, { new: true }).select('+photo.publicId');
      if (!candy) {
        return next(new HttpException(404, 'Candy does not exist'));
      }

      await invalidateCandy(id).catch(error => console.error('Error invalidating candy cache:', error));
      // A failure here fails the request: sending the same edit again announces it.
      await publishCandy(candy, req.user.appId);

      const { publicId, ...shownPhoto } = candy.toObject().photo;
      res.send({ ...candy.toObject(), photo: shownPhoto });
    } catch (error) {
      next(error);
    }
  };
  public create = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { name, description, price, photo }: z.infer<typeof candySchema> = req.body;

      const vendorId = req.user._id;

      const candy = await CandyModel.create({
        name,
        price,
        description,
        vendor: vendorId,
        photo,
        appId: uuidv4(),
      });

      await publishCandy(candy, req.user.appId);

      res.send(candy);
    } catch (error) {
      next(error);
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
