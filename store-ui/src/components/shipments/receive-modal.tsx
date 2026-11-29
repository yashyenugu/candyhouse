import {
  Button,
  Modal,
  ModalBody,
  ModalCloseButton,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  Text,
} from "@chakra-ui/react";
import { Form, Formik } from "formik";
import NumberInputControl from "@/components/ui/number-input-control";
import TextareaControl from "@/components/ui/textarea-control";
import {
  useReceiveShipmentMutation,
  useRejectShipmentMutation,
} from "@/api/shipment";
import { Shipment } from "@/api/shipment/types";

interface ReceiveModalProps {
  // The shipment being processed; the modal is open while set.
  shipment?: Shipment;
  onClose: () => void;
}

const ReceiveModal: React.FC<ReceiveModalProps> = ({ shipment, onClose }) => {
  const receive = useReceiveShipmentMutation();
  const reject = useRejectShipmentMutation();
  const busy = receive.isPending || reject.isPending;

  return (
    <Modal isOpen={Boolean(shipment)} onClose={onClose}>
      <ModalOverlay />
      <ModalContent>
        {shipment && (
          <Formik
            initialValues={{ receivedQty: shipment.expectedQty, notes: "" }}
            onSubmit={({ receivedQty, notes }) => {
              receive.mutate(
                {
                  id: shipment._id,
                  receivedQty: Number(receivedQty),
                  notes: notes.trim() || undefined,
                },
                { onSuccess: onClose }
              );
            }}
          >
            {({ values }) => (
              <Form>
                <ModalHeader textTransform="capitalize">
                  Receive {shipment.candyName ?? shipment.candyId}
                </ModalHeader>
                <ModalCloseButton />
                <ModalBody>
                  <Text mb={3}>Expected units: {shipment.expectedQty}</Text>
                  <NumberInputControl
                    name="receivedQty"
                    label="Counted units"
                    numberInputProps={{ min: 0 }}
                  />
                  <TextareaControl
                    name="notes"
                    label="Notes (required to reject)"
                  />
                </ModalBody>
                <ModalFooter gap={2}>
                  <Button
                    variant="ghost"
                    isDisabled={busy || !values.notes.trim()}
                    onClick={() =>
                      reject.mutate(
                        { id: shipment._id, notes: values.notes.trim() },
                        { onSuccess: onClose }
                      )
                    }
                  >
                    Reject
                  </Button>
                  <Button
                    colorScheme="pink"
                    type="submit"
                    isLoading={receive.isPending}
                    isDisabled={busy}
                  >
                    Confirm receipt
                  </Button>
                </ModalFooter>
              </Form>
            )}
          </Formik>
        )}
      </ModalContent>
    </Modal>
  );
};

export default ReceiveModal;
