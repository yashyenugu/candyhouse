import {
  Box,
  Checkbox,
  HStack,
  Input,
  RangeSlider,
  RangeSliderFilledTrack,
  RangeSliderThumb,
  RangeSliderTrack,
  Stack,
  Text,
} from "@chakra-ui/react";
import React from "react";
import { type CandyFilters } from "@/api/candy";

// The top of the slider means "no upper limit".
export const PRICE_SLIDER_MAX = 100;
const TYPING_PAUSE_MS = 300;

interface CandyFiltersProps {
  filters: CandyFilters;
  onChange: (filters: CandyFilters) => void;
}

const CandyFilterControls: React.FC<CandyFiltersProps> = ({
  filters,
  onChange,
}) => {
  const [search, setSearch] = React.useState(filters.q ?? "");
  const [range, setRange] = React.useState([0, PRICE_SLIDER_MAX]);

  // Follow the address bar (first load, back button).
  React.useEffect(() => setSearch(filters.q ?? ""), [filters.q]);
  React.useEffect(
    () =>
      setRange([filters.minPrice ?? 0, filters.maxPrice ?? PRICE_SLIDER_MAX]),
    [filters.minPrice, filters.maxPrice]
  );

  // Search once typing pauses, not on every key.
  React.useEffect(() => {
    if (search.trim() === (filters.q ?? "")) return;
    const timer = setTimeout(
      () => onChange({ ...filters, q: search.trim() || undefined }),
      TYPING_PAUSE_MS
    );
    return () => clearTimeout(timer);
  }, [search, filters, onChange]);

  const [low = 0, high = PRICE_SLIDER_MAX] = range;

  return (
    <Stack spacing={3} mb={4}>
      <Input
        type="search"
        aria-label="Search candies"
        placeholder="Search candies"
        maxLength={100}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <HStack spacing={6} alignItems="center">
        <Box flex={1}>
          <Text fontSize="sm">
            Price: ${low} to{" "}
            {high >= PRICE_SLIDER_MAX ? `$${PRICE_SLIDER_MAX}+` : `$${high}`}
          </Text>
          <RangeSlider
            aria-label={["Lowest price", "Highest price"]}
            min={0}
            max={PRICE_SLIDER_MAX}
            value={range}
            onChange={setRange}
            onChangeEnd={([min = 0, max = PRICE_SLIDER_MAX]) =>
              onChange({
                ...filters,
                minPrice: min > 0 ? min : undefined,
                maxPrice: max < PRICE_SLIDER_MAX ? max : undefined,
              })
            }
          >
            <RangeSliderTrack>
              <RangeSliderFilledTrack />
            </RangeSliderTrack>
            <RangeSliderThumb index={0} />
            <RangeSliderThumb index={1} />
          </RangeSlider>
        </Box>
        <Checkbox
          isChecked={filters.inStockOnly ?? false}
          onChange={(e) =>
            onChange({ ...filters, inStockOnly: e.target.checked || undefined })
          }
        >
          In stock only
        </Checkbox>
      </HStack>
    </Stack>
  );
};

export default CandyFilterControls;
