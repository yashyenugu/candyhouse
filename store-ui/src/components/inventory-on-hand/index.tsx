import { Text, Tooltip } from "@chakra-ui/react";

// Vendors can see stock but not edit it.
const InventoryOnHand: React.FC<{ count: number }> = ({ count }) => (
  <Tooltip label="Managed by CandyHouse warehouse. Use the Shipments page to send more stock.">
    <Text mb={2} fontSize="sm" textColor="gray.500" width="fit-content">
      Inventory on hand: {count}
    </Text>
  </Tooltip>
);

export default InventoryOnHand;
