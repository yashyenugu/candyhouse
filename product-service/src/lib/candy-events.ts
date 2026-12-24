import { ClientSession } from 'mongoose';
import { currentRequestId } from '@/lib/context';
import { captureTraceContext } from '@/lib/tracing';
import { Candy } from '@/models/candy.model';
import OutboxModel from '@/models/outbox.model';

export const CANDY_TOPIC = 'candy';

// The listing as other services need it. Stock is not part of it: order-service owns that. The candy must
// have been read with +photo.publicId, which queries leave out by default.
const listingOf = ({ appId, name, description, price, photo }: Candy, vendorAppId: string) => ({
  appId,
  name,
  description,
  price,
  photo: { url: photo.url, publicId: photo.publicId ?? '' },
  vendor: vendorAppId,
});

// Announces a candy as it is now. order-service keeps its catalog, and the prices it charges, from these.
// The event is queued in the outbox; pass the session of the transaction that changed the candy, so that
// both commit together.
export const publishCandy = async (candy: Candy, vendorAppId: string, session?: ClientSession): Promise<void> => {
  await OutboxModel.create(
    [
      {
        topic: CANDY_TOPIC,
        messages: [{ key: candy.appId, value: JSON.stringify(listingOf(candy, vendorAppId)) }],
        requestId: currentRequestId(),
        trace: captureTraceContext(),
      },
    ],
    { session },
  );
};
