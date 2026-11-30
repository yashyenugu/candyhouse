import {
  Box,
  Button,
  Center,
  Container,
  Heading,
  Stack,
} from "@chakra-ui/react";
import { Form, Formik } from "formik";
import VendorLayout from "@/layouts/vendor-layout";
import { NextPageWithLayout } from "@/pages/_app";
import Seo from "@/components/shared/seo";
import Pagination from "@/components/shared/pagination";
import SelectControl from "@/components/ui/select-control";
import NumberInputControl from "@/components/ui/number-input-control";
import ShipmentTable from "@/components/shipments/shipment-table";
import usePagination from "@/hooks/use-pagination/usePagination";
import { useVendorCatalogQuery } from "@/api/candy";
import { useCreateShipmentMutation, useShipmentsQuery } from "@/api/shipment";

const VendorShipments: NextPageWithLayout = () => {
  const { page, cursor, handleNextPage, handlePrevPage } = usePagination();
  const { data } = useShipmentsQuery(cursor);
  const { data: catalog } = useVendorCatalogQuery();
  const create = useCreateShipmentMutation();

  return (
    <>
      <Seo title="Shipments" />
      <Container maxW="3xl" py={8}>
        <Stack spacing={8}>
          <Box>
            <Heading size="md" mb={4}>
              New shipment
            </Heading>
            <Formik
              initialValues={{ candyId: "", expectedQty: 1 }}
              onSubmit={({ candyId, expectedQty }, { resetForm }) => {
                create.mutate(
                  { candyId, expectedQty: Number(expectedQty) },
                  { onSuccess: () => resetForm() }
                );
              }}
            >
              {({ values }) => (
                <Form>
                  <Stack spacing={3}>
                    <SelectControl
                      name="candyId"
                      label="Candy"
                      selectProps={{ placeholder: "Select a candy" }}
                    >
                      {catalog?.items.map((candy) => (
                        <option key={candy.appId} value={candy.appId}>
                          {candy.name}
                        </option>
                      ))}
                    </SelectControl>
                    <NumberInputControl
                      name="expectedQty"
                      label="Units you are sending"
                      numberInputProps={{ min: 1 }}
                    />
                    <Button
                      type="submit"
                      colorScheme="pink"
                      isLoading={create.isPending}
                      isDisabled={
                        !values.candyId || !(Number(values.expectedQty) >= 1)
                      }
                    >
                      File shipment
                    </Button>
                  </Stack>
                </Form>
              )}
            </Formik>
          </Box>
          <Box>
            <Heading size="md" mb={4}>
              Your shipments
            </Heading>
            {data && (
              <>
                <ShipmentTable
                  shipments={data.items}
                  linkUrl="/vendor/shipments"
                />
                <Center mt={4}>
                  <Pagination
                    page={page}
                    handleNextPage={() => handleNextPage(data.nextCursor)}
                    handlePrevPage={handlePrevPage}
                    hasMore={Boolean(data.nextCursor)}
                  />
                </Center>
              </>
            )}
          </Box>
        </Stack>
      </Container>
    </>
  );
};

VendorShipments.getLayout = (page) => <VendorLayout>{page}</VendorLayout>;

export default VendorShipments;
