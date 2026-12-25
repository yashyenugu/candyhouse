import AdminLayout from "@/layouts/admin-layout";
import { NextPageWithLayout } from "@/pages/_app";
// import { api } from "@/utils/api";
import {
  Text,
  Box,
  Button,
  Container,
  Divider,
  Grid,
  Heading,
  HStack,
  Stack,
} from "@chakra-ui/react";
import { useRouter } from "next/router";
import Image from "next/image";
import { ADMIN_ACTIONS, normalizeStatus, Status } from "@/utils/types/orders";
import { useOrderByIdQuery, useOrderStatusMutation } from "@/api/order";
import { OrderSteps } from "@/components/order-status";
import Seo from "@/components/shared/seo";
import { formatPrice } from "@/utils/format-price";

const Order: NextPageWithLayout = () => {
  const router = useRouter();

  const {
    isLoading: isCandyLoading,
    data: order,
    refetch,
  } = useOrderByIdQuery(router.query.id as string | undefined);

  const { mutate, isPending } = useOrderStatusMutation({
    async onSuccess() {
      await refetch();
    },
  });

  return (
    <>
      <Seo title="View Order" />
      {order && (
        <>
          <Container
            maxW="3xl"
            py={{ base: "12", md: "24" }}
            px={{ base: "0", sm: "8" }}
          >
            <Stack spacing={4}>
              <Box>
                <Heading as="h2" size="lg">
                  Order Details
                </Heading>
                <Box my={2}>
                  <OrderSteps status={order.status} />
                </Box>
                <Text>Address: {order.address}</Text>
                <Text>Price: {formatPrice(order.price)}</Text>
                <Text>Payment: {order.paymentId}</Text>
                <HStack mt={3}>
                  {ADMIN_ACTIONS[normalizeStatus(order.status)].map(
                    ({ to, label }) => (
                      <Button
                        key={to}
                        isLoading={isPending}
                        colorScheme={to === Status.Cancelled ? "gray" : "pink"}
                        onClick={() => {
                          mutate({ id: order._id, to });
                        }}
                      >
                        {label}
                      </Button>
                    )
                  )}
                </HStack>
              </Box>
              <Divider />
              <Box>
                <Heading as="h2" size="lg">
                  Items
                </Heading>
                {order.items.map((item) => (
                  <Grid
                    key={item._id}
                    templateColumns="1fr 120px auto"
                    alignItems="center"
                    gap={2}
                  >
                    <Text textTransform="capitalize">{item.name}</Text>
                    <Text>Quantity: {item.qty}</Text>
                    <Box
                      position="relative"
                      h={{ base: "50px", sm: "100px" }}
                      w={{ base: "50px", sm: "100px" }}
                    >
                      <Image src={item.photo.url} alt={item.name} fill />
                    </Box>
                  </Grid>
                ))}
              </Box>
            </Stack>
          </Container>
        </>
      )}
    </>
  );
};

Order.getLayout = (page) => {
  return <AdminLayout>{page}</AdminLayout>;
};

export default Order;
