import { Badge } from "@chakra-ui/react";
import { ShipmentStatus } from "@/api/shipment/types";

const colors: Record<ShipmentStatus, string> = {
  pending: "yellow",
  received: "green",
  rejected: "red",
};

const ShipmentStatusBadge: React.FC<{ status: ShipmentStatus }> = ({
  status,
}) => <Badge colorScheme={colors[status]}>{status}</Badge>;

export default ShipmentStatusBadge;
