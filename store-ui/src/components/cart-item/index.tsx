import { useAppDispatch } from "@/store/hooks";
import { addCandyToCart, removeCandyFromCart } from "@/store/modules/cart";
import { CartCandy } from "@/store/types";
import {
  Box,
  HStack,
  Text,
  VStack,
  Button,
  SimpleGrid,
  GridItem,
} from "@chakra-ui/react";
import Image from "next/image";
import { formatPrice } from "@/utils/format-price";

interface CartItemProps {
  candy: CartCandy;
}

const CartItem: React.FC<CartItemProps> = ({ candy }) => {
  const dispatch = useAppDispatch();
  return (
    <SimpleGrid w="full" columns={12} spacingX={2} px={1}>
      <GridItem colSpan={2}>
        <Box position="relative" h={{base: "40px",sm:"100px"}} w={{base: "40px",sm:"100px"}}>
          <Image src={candy.photo.url} alt={candy.name} fill />
        </Box>
      </GridItem>
      <GridItem colSpan={2}>
        <VStack h="full" alignItems="start" justifyContent={"center"}>
          <Text fontSize={{base:"sm",sm:"md"}} fontWeight="" textTransform="capitalize">
            {candy.name}
          </Text>
          <Text fontWeight="semibold" fontSize="sm">
            {formatPrice(candy.price)}
          </Text>
        </VStack>
      </GridItem>

      <GridItem colSpan={2} colStart={11}>
        <HStack
          w="full"
          h="full"
          spacing={3}
          alignItems="center"
          justifyContent="center"
        >
          <Button
            size="sm"
            isDisabled={candy.qty >= candy.displayStock}
            onClick={() => {
              dispatch(addCandyToCart({ candy }));
            }}
          >
            +
          </Button>
          <Text>{candy.qty}</Text>
          <Button
            size="sm"
            onClick={() => {
              dispatch(removeCandyFromCart({ candy }));
            }}
          >
            -
          </Button>
        </HStack>
      </GridItem>
    </SimpleGrid>
  );
};

export default CartItem;
