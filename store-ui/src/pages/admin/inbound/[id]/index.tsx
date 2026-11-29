import { Button, Container, Spinner, Text } from "@chakra-ui/react";
import { useRouter } from "next/router";
import { useState } from "react";
import AdminLayout from "@/layouts/admin-layout";
import { NextPageWithLayout } from "@/pages/_app";
import Seo from "@/components/shared/seo";
import ShipmentDetails from "@/components/shipments/shipment-details";
import ReceiveModal from "@/components/shipments/receive-modal";
import { useShipmentByIdQuery } from "@/api/shipment";

const InboundShipment: NextPageWithLayout = () => {
  const router = useRouter();
  const { data: shipment, isError } = useShipmentByIdQuery(
    router.query.id as string | undefined
  );
  const [receiving, setReceiving] = useState(false);

  return (
    <>
      <Seo title="Inbound shipment" />
      <Container maxW="3xl" py={8}>
        {shipment ? (
          <>
            <ShipmentDetails shipment={shipment} />
            {shipment.status === "pending" && (
              <Button
                mt={4}
                colorScheme="pink"
                onClick={() => setReceiving(true)}
              >
                Receive
              </Button>
            )}
          </>
        ) : isError ? (
          <Text>Shipment not found.</Text>
        ) : (
          <Spinner />
        )}
        <ReceiveModal
          shipment={receiving ? shipment : undefined}
          onClose={() => setReceiving(false)}
        />
      </Container>
    </>
  );
};

InboundShipment.getLayout = (page) => <AdminLayout>{page}</AdminLayout>;

export default InboundShipment;
