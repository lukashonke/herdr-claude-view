import { CameraView, useCameraPermissions } from "expo-camera";
import { useRef } from "react";
import { Linking, View } from "react-native";

import { Button, Sheet, Text } from "@/ui";

/** The camera in a sheet, reporting the first QR code that looks like a pairing link. */
export function QrScannerSheet({ open, onClose, onScan }: { open: boolean; onClose: () => void; onScan: (data: string) => void }) {
  const [permission, request] = useCameraPermissions();
  const done = useRef(false);

  return (
    <Sheet open={open} onClose={onClose} title="Scan the pairing code">
      <View className="gap-4 pb-2">
        {!permission ? null : permission.granted ? (
          <View className="aspect-square w-full overflow-hidden rounded-lg bg-code-bg">
            {open && (
              <CameraView
                style={{ flex: 1 }}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={({ data }) => {
                  if (done.current || !/^herdrchat:/i.test(data)) return;
                  done.current = true;
                  onScan(data);
                  setTimeout(() => (done.current = false), 1500);
                }}
              />
            )}
          </View>
        ) : (
          <View className="gap-3">
            <Text tone="muted">Herdr Chat needs the camera to read the QR code. Nothing is recorded.</Text>
            {permission.canAskAgain ? (
              <Button label="Allow the camera" variant="primary" block onPress={request} />
            ) : (
              <Button label="Open settings" variant="primary" block onPress={() => Linking.openSettings()} />
            )}
          </View>
        )}
        <Text variant="label" tone="muted">
          Point the camera at the code that <Text variant="code">herdr-claude-view pair</Text> prints in the terminal.
        </Text>
      </View>
    </Sheet>
  );
}
