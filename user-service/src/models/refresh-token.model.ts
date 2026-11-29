import { getModelForClass, index, modelOptions, prop } from "@typegoose/typegoose";

// One row per issued refresh token. Only a hash is stored, so the database alone cannot sign anyone in.
@modelOptions({ schemaOptions: { timestamps: true } })
@index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
@index({ familyId: 1 })
export class RefreshToken {
  // The user's appId.
  @prop({ type: String, required: true })
  userId!: string;

  // Shared by every token descended from one sign-in.
  @prop({ type: String, required: true })
  familyId!: string;

  @prop({ type: String, required: true, unique: true })
  tokenHash!: string;

  @prop({ type: Date, required: true })
  expiresAt!: Date;

  @prop({ type: Date })
  revokedAt?: Date;

  // Hash of the token this one was exchanged for. A token that has one is used up.
  @prop({ type: String })
  replacedBy?: string;
}

export const RefreshTokenModel = getModelForClass(RefreshToken);
