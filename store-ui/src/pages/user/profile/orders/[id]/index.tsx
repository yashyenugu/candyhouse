import { NextPageWithLayout } from "@/pages/_app";

import React, { useState } from "react";
import UserLayout from "@/layouts/user-layout";
import {
  Box,
  Button,
  Container,
  Divider,
  Grid,
  Heading,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useRouter } from "next/router";
import Image from "next/image";

import { useCancelOrderMutation, useOrderByIdQuery } from "@/api/order";
import { useQueryClient } from "@tanstack/react-query";
import { ORDER_RQ } from "@/utils/types/react-query";
import Seo from "@/components/shared/seo";
import { OrderSteps } from "@/components/order-status";
import { normalizeStatus, Status } from "@/utils/types/orders";
import { formatPrice } from "@/utils/format-price";

const Order: NextPageWithLayout = () => {
  const router = useRouter();

  const { mutate } = useCancelOrderMutation();
  const queryClient = useQueryClient();


  const {
    data: order,
    
    refetch,
  } = useOrderByIdQuery(router.query.id as string | undefined);

  const [isCancellationModalOpen, setIsCancellationModalOpen] = useState(false);

  const openCancellationModal = () => {
    setIsCancellationModalOpen(true);
  };

  // Function to close the cancellation modal
  const closeCancellationModal = () => {
    setIsCancellationModalOpen(false);
  };

  const confirmOrderCancellation = async () => {
    mutate({ id: order!._id });
    closeCancellationModal();
    // Close the modal after confirmation
    queryClient.invalidateQueries({ queryKey: [ORDER_RQ.ORDER, order!._id] });
    await refetch();
  };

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
              {normalizeStatus(order.status) === Status.Placed && (
                <Box>
                  <Button colorScheme="pink" onClick={openCancellationModal}>
                    Cancel Order
                  </Button>
                </Box>
              )}
            </Stack>
          </Container>

          <Modal
            isOpen={isCancellationModalOpen}
            onClose={closeCancellationModal}
          >
            <ModalOverlay />
            <ModalContent>
              <ModalHeader>Confirm Order Cancellation</ModalHeader>
              <ModalCloseButton />
              <ModalBody>Are you sure you want to cancel this order?</ModalBody>
              <ModalFooter>
                <Button colorScheme="pink" mr={2} onClick={confirmOrderCancellation}>
                  Confirm
                </Button>
                <Button variant="ghost" onClick={closeCancellationModal}>
                  Close
                </Button>
              </ModalFooter>
            </ModalContent>
          </Modal>
        </>
      )}
    </>
  );
};

Order.getLayout = (page) => <UserLayout>{page}</UserLayout>;

export default Order;
