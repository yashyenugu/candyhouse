import { Container, Spinner, Text } from "@chakra-ui/react";
import { useRouter } from "next/router";
import VendorLayout from "@/layouts/vendor-layout";
import { NextPageWithLayout } from "@/pages/_app";
import Seo from "@/components/shared/seo";
import ShipmentDetails from "@/components/shipments/shipment-details";
import { useShipmentByIdQuery } from "@/api/shipment";

const VendorShipment: NextPageWithLayout = () => {
  const router = useRouter();
  const { data: shipment, isError } = useShipmentByIdQuery(
    router.query.id as string | undefined
  );

  return (
    <>
      <Seo title="Shipment" />
      <Container maxW="3xl" py={8}>
        {shipment ? (
          <ShipmentDetails shipment={shipment} />
        ) : isError ? (
          <Text>Shipment not found.</Text>
        ) : (
          <Spinner />
        )}
      </Container>
    </>
  );
};

VendorShipment.getLayout = (page) => <VendorLayout>{page}</VendorLayout>;

export default VendorShipment;
