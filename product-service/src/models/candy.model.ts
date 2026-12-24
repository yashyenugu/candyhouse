import mongoose from 'mongoose';
import { Ref, ReturnModelType, index } from '@typegoose/typegoose';
import { prop, modelOptions, getModelForClass, pre } from '@typegoose/typegoose';
import { User } from '@models/user.model';
import { Photo } from '@models/photo.model';

@modelOptions({ schemaOptions: { timestamps: true } })
// Names are unique whatever their case.
@index({ name: 1 }, { name: 'name_ci_unique', unique: true, collation: { locale: 'en', strength: 2 } })
// Match the list queries: newest first, with _id breaking ties, for the store and for one vendor.
@index({ createdAt: -1, _id: -1 })
@index({ vendor: 1, createdAt: -1, _id: -1 })
// Text search in the store; a collection can have only one text index.
@index({ name: 'text', description: 'text' })
export class Candy {
  readonly _id!: string;

  @prop({
    required: true,
    trim: true,
    type: String,
  })
  name!: string;

  @prop({
    required: true,

    trim: true,
    type: String,
  })
  description!: string;

  @prop({
    required: true,
    min: [0, 'Price must be at least 0'],
    type: Number,
  })
  price!: number;

  @prop({
    type: String,
    required: [true, 'Candy must have a app specific id'],
  })
  appId!: string;

  // A copy of order-service's stock count, for display. Only inventory.changed events set it.
  @prop({
    required: true,
    default: 0,
    min: [0, 'Stock must be at least 0'],
    type: Number,
  })
  displayStock!: number;

  // Version of the inventory event that set displayStock.
  @prop({
    default: 0,
    type: Number,
  })
  stockVersion!: number;

  @prop({
    type: mongoose.SchemaTypes.ObjectId,
    //required: [true, "Candy must have a vendor ID"],
    required: true,
    ref: () => User,
  })
  vendor!: Ref<User>;

  @prop({
    type: Photo,
    required: true,
  })
  photo!: Photo;

  readonly createdAt?: Date;

  readonly updatedAt?: Date;
}

const CandyModel = (mongoose.models.Candy ||
  // eslint-disable-next-line @typescript-eslint/ban-types
  getModelForClass(Candy)) as ReturnModelType<typeof Candy, {}>;

// const CandyModel = getModelForClass(Candy);

export default CandyModel;
