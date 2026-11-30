import { producer } from '@/lib/kafka';
import { currentRequestId } from '@/lib/context';
import { captureTraceContext } from '@/lib/tracing';
import { Candy } from '@/models/candy.model';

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
export const publishCandy = async (candy: Candy, vendorAppId: string): Promise<void> => {
  const requestId = currentRequestId();
  await producer.connect();
  await producer.send({
    topic: CANDY_TOPIC,
    messages: [
      {
        key: candy.appId,
        value: JSON.stringify(listingOf(candy, vendorAppId)),
        headers: { ...captureTraceContext(), ...(requestId ? { 'x-request-id': requestId } : {}) },
      },
    ],
  });
};
