import { Badge, HStack, Text } from "@chakra-ui/react";
import {
  FULFILMENT_STEPS,
  normalizeStatus,
  Status,
} from "@/utils/types/orders";

const colors: Record<Status, string> = {
  [Status.Placed]: "yellow",
  [Status.Packed]: "orange",
  [Status.Shipped]: "blue",
  [Status.Delivered]: "green",
  [Status.Cancelled]: "red",
  [Status.RefundPending]: "purple",
  [Status.Refunded]: "gray",
};

export const OrderStatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const current = normalizeStatus(status);
  return (
    <Badge colorScheme={colors[current]}>{current.replace("_", " ")}</Badge>
  );
};

// placed > packed > shipped > delivered, with the reached steps highlighted. Cancelled and refund
// states are off this path, so only the badge is shown for them.
export const OrderSteps: React.FC<{ status: string }> = ({ status }) => {
  const reached = FULFILMENT_STEPS.indexOf(normalizeStatus(status));
  if (reached < 0) return <OrderStatusBadge status={status} />;

  return (
    <HStack spacing={2} flexWrap="wrap">
      {FULFILMENT_STEPS.map((step, index) => (
        <HStack key={step} spacing={2}>
          {index > 0 && <Text color="gray.400">&gt;</Text>}
          <Badge
            colorScheme={index <= reached ? colors[step] : "gray"}
            variant={index <= reached ? "solid" : "outline"}
            aria-current={index === reached ? "step" : undefined}
          >
            {step}
          </Badge>
        </HStack>
      ))}
    </HStack>
  );
};
