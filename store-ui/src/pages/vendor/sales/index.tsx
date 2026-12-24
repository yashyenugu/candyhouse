import {
  Container,
  FormControl,
  FormLabel,
  Heading,
  HStack,
  Input,
  Spinner,
  Table,
  TableContainer,
  Tbody,
  Td,
  Text,
  Th,
  Thead,
  Tr,
} from "@chakra-ui/react";
import { useState } from "react";
import VendorLayout from "@/layouts/vendor-layout";
import { NextPageWithLayout } from "@/pages/_app";
import Seo from "@/components/shared/seo";
import Sparkline from "@/components/sparkline";
import { useVendorSalesQuery } from "@/api/sales";
import { formatPrice } from "@/utils/format-price";

const VendorSales: NextPageWithLayout = () => {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const invalidRange = Boolean(from && to && from > to);
  const { data, isError } = useVendorSalesQuery(from, invalidRange ? "" : to);

  return (
    <>
      <Seo title="Sales" />
      <Container maxW="4xl" py={8}>
        <Heading size="md" mb={4}>
          Sales
        </Heading>
        <HStack spacing={4} mb={6} alignItems="flex-end">
          <FormControl maxW="200px">
            <FormLabel>From</FormLabel>
            <Input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </FormControl>
          <FormControl maxW="200px">
            <FormLabel>To</FormLabel>
            <Input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </FormControl>
        </HStack>
        {invalidRange && (
          <Text color="red.500" mb={4}>
            &quot;From&quot; is after &quot;To&quot;; showing everything since
            &quot;From&quot;.
          </Text>
        )}
        {isError && <Text>Could not load your sales.</Text>}
        {!data && !isError && <Spinner />}
        {data && data.length === 0 && <Text>You have no candies yet.</Text>}
        {data && data.length > 0 && (
          <TableContainer>
            <Table size="sm">
              <Thead>
                <Tr>
                  <Th>Candy</Th>
                  <Th isNumeric>Units sold</Th>
                  <Th isNumeric>Revenue</Th>
                  <Th isNumeric>On hand</Th>
                  <Th>Last 30 days</Th>
                </Tr>
              </Thead>
              <Tbody>
                {data.map((row) => (
                  <Tr key={row.candy}>
                    <Td textTransform="capitalize">{row.name}</Td>
                    <Td isNumeric>{row.unitsSold}</Td>
                    <Td isNumeric>{formatPrice(row.revenue)}</Td>
                    <Td isNumeric>{row.onHand}</Td>
                    <Td>
                      <Sparkline
                        values={row.daily}
                        label={`${row.name}: ${row.daily.reduce(
                          (a, b) => a + b,
                          0
                        )} units in the last 30 days`}
                      />
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
          </TableContainer>
        )}
      </Container>
    </>
  );
};

VendorSales.getLayout = (page) => <VendorLayout>{page}</VendorLayout>;

export default VendorSales;
