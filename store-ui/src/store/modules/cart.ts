import { createSlice } from "@reduxjs/toolkit";
import { CartCandy } from "../types";

interface CartState {
  items: CartCandy[];
  value: number;
  price: number;
}

const initialState: CartState = {
  items: [],
  price: 0,
  value: 0,
};

// Added up in whole cents, as order-service does: adding prices as floats gives 10.700000000000001.
const totalOf = (items: CartCandy[]): number =>
  items.reduce((cents, item) => cents + Math.round(item.price * 100) * item.qty, 0) / 100;

export const appSlice = createSlice({
  name: "cart",
  initialState,
  reducers: {
    addCandyToCart: (state, action) => {
      const cartArr = [...state.items];
      const inStock: number = action.payload.candy.displayStock ?? Infinity;

      if (cartArr.find((candy) => candy._id === action.payload.candy._id)) {
        const candyIndex = cartArr.findIndex(
          (candy) => candy._id === action.payload.candy._id
        );
        // Never put more in the cart than the store has.
        if (cartArr[candyIndex]!.qty >= inStock) return;
        cartArr[candyIndex]!.qty++;
      } else {
        if (inStock < 1) return;
        // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
        cartArr.push({
          ...(action.payload.candy),
          qty: 1,
        });
      }

      //   const cartPrice = state.price + (action.payload.candy.price as number);
      const cartPrice = totalOf(cartArr);

      localStorage.setItem(
        "cart",
        JSON.stringify({
          items: cartArr,
          price: cartPrice,
          value: state.value + 1,
        })
      );

      state.items = cartArr;
      state.price = cartPrice;
      state.value = state.value + 1;
    },
    removeCandyFromCart: (state, action) => {
      const cartArr = [...state.items];

      // if burger already exists
      if (cartArr.find((candy) => candy._id === action.payload.candy._id)) {
        const candyIndex = cartArr.findIndex(
          (candy) => candy._id === action.payload.candy._id
        );

        if (candyIndex !== -1) {
          if (cartArr[candyIndex]!.qty > 1) {
            cartArr[candyIndex]!.qty--;
          } else {
            cartArr.splice(candyIndex, 1);
          }
        }
      }

      const cartPrice = totalOf(cartArr);

      localStorage.setItem(
        "cart",
        JSON.stringify({
          items: cartArr,
          price: cartPrice,
          value: state.value - 1,
        })
      );

      state.items = cartArr;
      state.price = cartPrice;
      state.value = state.value - 1;
    },
    removeCandyInstancesFromCart: (state, action) => {
      const cartArr = [...state.items];

      if (cartArr.find((candy) => candy._id === action.payload.candy._id)) {
        const candyIndex = cartArr.findIndex(
          (burger) => burger._id === action.payload.candy._id
        );

        cartArr.splice(candyIndex, 1);
      }

      const cartPrice = totalOf(cartArr);

      const cartValue = state.value - action.payload.candy.qty;

      localStorage.setItem(
        "cart",
        JSON.stringify({
          items: cartArr,
          price: cartPrice,
          value: cartValue,
        })
      );

      state.items = cartArr;
      state.price = cartPrice;
      state.value = cartValue;
    },
    clearCart: (state) => {
      state.items = [];
      state.price = 0;
      state.value = 0;

      localStorage.removeItem("cart");
    },
    initCart: (state) => {
      const cart = JSON.parse(localStorage.getItem("cart") || "{}");

      // A cart saved in an older shape has no per-item qty and cannot be priced.
      if (cart.items?.some((item: CartCandy) => typeof item.qty !== "number")) {
        localStorage.removeItem("cart");
        return;
      }

      state.items = cart.items || [];
      // Recomputed rather than read, so a total saved by an older version is corrected.
      state.price = totalOf((cart.items || []) as CartCandy[]);
      state.value = cart.value || 0;
    },
  },
});

export const {
  addCandyToCart,
  removeCandyFromCart,
  removeCandyInstancesFromCart,
  clearCart,
  initCart,
} = appSlice.actions;

export default appSlice.reducer;
