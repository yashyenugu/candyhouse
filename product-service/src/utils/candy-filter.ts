import { candySearchSchema } from '@/utils/schemas/candy';

// The Mongo filter for the store's search box and filters. Each part is optional and they combine.
export const candyFilter = (query: unknown): Record<string, unknown> => {
  const { q, minPrice, maxPrice, inStockOnly } = candySearchSchema.parse(query);

  const price = {
    ...(minPrice !== undefined ? { $gte: minPrice } : {}),
    ...(maxPrice !== undefined ? { $lte: maxPrice } : {}),
  };
  return {
    // Matches whole words (and their stems) in the name or description.
    ...(q ? { $text: { $search: q } } : {}),
    ...(Object.keys(price).length > 0 ? { price } : {}),
    ...(inStockOnly === 'true' ? { displayStock: { $gt: 0 } } : {}),
  };
};
