import {
  Button,
  Table,
  TableContainer,
  Tbody,
  Td,
  Text,
  Th,
  Thead,
  Tr,
} from "@chakra-ui/react";
import Link from "next/link";
import format from "date-fns/format";
import { Shipment } from "@/api/shipment/types";
import ShipmentStatusBadge from "./status-badge";

interface ShipmentTableProps {
  shipments: Shipment[];
  linkUrl: string;
  // Extra buttons for a row.
  actions?: (shipment: Shipment) => React.ReactNode;
}

const ShipmentTable: React.FC<ShipmentTableProps> = ({
  shipments,
  linkUrl,
  actions,
}) => {
  if (shipments.length === 0) return <Text my={4}>No shipments.</Text>;

  return (
    <TableContainer>
      <Table size="sm">
        <Thead>
          <Tr>
            <Th>Candy</Th>
            <Th>Filed</Th>
            <Th isNumeric>Expected</Th>
            <Th isNumeric>Received</Th>
            <Th>Status</Th>
            <Th />
          </Tr>
        </Thead>
        <Tbody>
          {shipments.map((shipment) => (
            <Tr key={shipment._id}>
              <Td textTransform="capitalize">
                {shipment.candyName ?? shipment.candyId}
              </Td>
              <Td>{format(new Date(shipment.createdAt), "MM/dd/yyyy")}</Td>
              <Td isNumeric>{shipment.expectedQty}</Td>
              <Td isNumeric>{shipment.receivedQty ?? "-"}</Td>
              <Td>
                <ShipmentStatusBadge status={shipment.status} />
              </Td>
              <Td>
                {actions?.(shipment)}
                <Link href={`${linkUrl}/${shipment._id}`}>
                  <Button size="sm" variant="ghost">
                    View
                  </Button>
                </Link>
              </Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
    </TableContainer>
  );
};

export default ShipmentTable;
