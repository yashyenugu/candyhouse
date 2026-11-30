import { Box, Heading, Stack, Text } from "@chakra-ui/react";
import format from "date-fns/format";
import { Shipment } from "@/api/shipment/types";
import ShipmentStatusBadge from "./status-badge";

const when = (date: string) => format(new Date(date), "MM/dd/yyyy HH:mm");

const ShipmentDetails: React.FC<{ shipment: Shipment }> = ({ shipment }) => (
  <Stack spacing={2}>
    <Heading as="h2" size="lg" textTransform="capitalize">
      {shipment.candyName ?? shipment.candyId}
    </Heading>
    <Box>
      <ShipmentStatusBadge status={shipment.status} />
    </Box>
    <Text>Shipment: {shipment._id}</Text>
    <Text>Filed: {when(shipment.createdAt)}</Text>
    <Text>Expected units: {shipment.expectedQty}</Text>
    {shipment.receivedQty !== undefined && (
      <Text>Received units: {shipment.receivedQty}</Text>
    )}
    {shipment.receivedAt && <Text>Received: {when(shipment.receivedAt)}</Text>}
    {shipment.notes && <Text>Notes: {shipment.notes}</Text>}
  </Stack>
);

export default ShipmentDetails;
