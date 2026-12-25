import { NextPageWithLayout } from "@/pages/_app";
// import { api } from "@/utils/api";
import {
  Text,
  Box,
  Container,
  Flex,
  Button,
  Heading,
  Stack,
  Input,
  useToast,
} from "@chakra-ui/react";
import { useRouter } from "next/router";
import Image from "next/image";

import { Form, Formik } from "formik";

import InputControl from "@/components/ui/input-control";
import TextareaControl from "@/components/ui/textarea-control";

import VendorLayout from "@/layouts/vendor-layout";

import NumberInputControl from "@/components/ui/number-input-control";

import React, { useState } from "react";
import useImageUpload from "@/hooks/use-image-upload";
import {
  useCandyByIdQuery,
  useSignedUrlQuery,
  useUpdateCandyMutation,
} from "@/api/candy";
import Seo from "@/components/shared/seo";
import InventoryOnHand from "@/components/inventory-on-hand";
import { formatPrice } from "@/utils/format-price";

const Candy: NextPageWithLayout = () => {
  const router = useRouter();

  const { mutateAsync } = useUpdateCandyMutation(router.query.id as string);

  const { data: candy } = useCandyByIdQuery(router.query.id as string | undefined);

  const imageRef = React.useRef<any>();
  const { imageDataURI, imageUrl, uploadFile, reset: resetImage } =
    useImageUpload();

  const [editMode, setEditMode] = useState(false);
  const [imageChanged, setImageChanged] = useState(false);

  const { refetch } = useSignedUrlQuery();
  const toast = useToast();

  // Uploads the picked image to Cloudinary. Resolves to nothing, after saying why, if it could not.
  const uploadPhoto = async (image: string) => {
    try {
      // A failed refetch still carries the last signature, so check isError too.
      const { data: signed, isError } = await refetch();
      if (isError || !signed?.url) throw new Error("No signed upload URL");

      const formData = new FormData();
      formData.append("file", image);
      formData.append("signature", signed.signature);
      formData.append("api_key", signed.api_key);
      formData.append("timestamp", `${signed.timestamp}`);
      formData.append("folder", `candies`);

      const response = await fetch(signed.url, {
        method: "POST",
        body: formData,
      });
      if (!response.ok) throw new Error("Image upload failed");

      const uploaded = (await response.json()) as {
        public_id: string;
        secure_url: string;
      };
      return { publicId: uploaded.public_id, url: uploaded.secure_url };
    } catch {
      toast({
        title: "Could not upload the photo",
        description: "Your changes were not saved. Please try again.",
        status: "error",
        duration: 5000,
        isClosable: true,
      });
      return undefined;
    }
  };

  if (candy)
    return (
      <>
        <Seo title="View Candy" />

        <Container
          maxW="lg"
          py={{ base: "12", md: "24" }}
          px={{ base: "0", sm: "8" }}
        >
          <Stack spacing="8">
            <Stack spacing="6">
              <Stack spacing={{ base: "2", md: "3" }} textAlign="center">
                <Heading size={{ base: "xs", md: "sm", lg: "xl" }}>
                  View/Edit your candy
                </Heading>
              </Stack>
            </Stack>
            <Box
              py={{ base: "0", sm: "8" }}
              px={{ base: "4", sm: "10" }}
              bg={{ base: "transparent", sm: "bg.surface" }}
              boxShadow={{ base: "none", sm: "md" }}
              borderRadius={{ base: "none", sm: "xl" }}
            >
              <Formik
                initialValues={candy}
                //validationSchema={toFormikValidationSchema(candySchema)}
                // Not while editing: a stock change would overwrite what is being typed.
                enableReinitialize={!editMode}
                onSubmit={async (values) => {
                  let { photo } = values;
                  if (imageDataURI) {
                    const uploaded = await uploadPhoto(imageDataURI);
                    if (!uploaded) return;
                    photo = uploaded;
                  }

                  try {
                    await mutateAsync({
                      ...values,
                      price: Number(values.price),
                      photo,
                    });
                  } catch {
                    // The mutation shows the error. Stay in edit mode with the typed values.
                    return;
                  }
                  setEditMode(false);
                  setImageChanged(false);
                  resetImage();
                }}
              >
                {({ isSubmitting, isValid, dirty, resetForm }) => (
                  <Form>
                    {editMode ? (
                      <>
                        <InputControl
                          name="name"
                          label="Name"
                          placeholder="Name"
                        />
                        <TextareaControl
                          name="description"
                          label="Description"
                          placeholder="Name"
                        />

                        <NumberInputControl name="price" label="Price" allowDecimals />
                        <InventoryOnHand count={candy.displayStock} />
                        <Input
                          display="none"
                          type="file"
                          ref={imageRef}
                          onChange={uploadFile}
                        />
                      </>
                    ) : (
                      <>
                        <Text>Name: {candy.name}</Text>
                        <Text>Description: {candy.description}</Text>
                        <InventoryOnHand count={candy.displayStock} />
                        <Text>Price: {formatPrice(candy.price)}</Text>

                        {/* <Image
                            src={candy.photo.url || ""}
                            alt="Candy Picture"
                            fill
                          /> */}
                      </>
                    )}

                    <Flex
                      my={4}
                      w="full"
                      alignItems="center"
                      justifyContent="space-between"
                    >
                      <Box position="relative" h={20} w={20}>
                        <Image
                          src={imageUrl ? imageUrl : candy.photo.url}
                          alt="Candy Picture"
                          fill
                        />
                      </Box>
                      {editMode && (
                        <Button
                          onClick={() => {
                            setImageChanged(true);
                            imageRef.current.click();
                          }}
                          type="button"
                        >
                          Change Image
                        </Button>
                      )}
                    </Flex>

                    {editMode ? (
                      <>
                        {/* dirty && valid || !dirty && isValid && imageDataUri */}

                        <Button
                          isLoading={isSubmitting}
                          // isDisabled={isSubmitting || !isValid || !dirty}
                          isDisabled={
                            !(
                              (imageChanged && isValid) ||
                              (isValid && dirty)
                            ) || isSubmitting
                          }
                          colorScheme="pink"
                          type="submit"
                          w="full"
                          mb={2}
                        >
                          Save
                        </Button>
                        <Button
                          onClick={() => {
                            resetForm();
                            setImageChanged(false);
                            resetImage();
                            setEditMode(false);
                          }}
                          colorScheme="pink"
                          w="full"
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        onClick={() => setEditMode(true)}
                        colorScheme="pink"
                        w="full"
                      >
                        Edit
                      </Button>
                    )}
                  </Form>
                )}
              </Formik>
            </Box>
          </Stack>
        </Container>
      </>
    );
};

Candy.getLayout = (page) => {
  return <VendorLayout>{page}</VendorLayout>;
};

export default Candy;
