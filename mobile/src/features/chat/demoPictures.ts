// The demo transcripts' pictures, bundled with the app (invented test pictures).
import { Image } from "react-native";

import type { PictureSource } from "@/client/connection";
import { DEMO_PICTURE } from "@/client/demo/pictures";

const uri = (asset: number) => Image.resolveAssetSource(asset)?.uri ?? "";

export function demoPictures(): Record<string, PictureSource> {
  return {
    [DEMO_PICTURE.checkout]: { uri: uri(require("../../../assets/demo/pictures/checkout-coupon.png")) },
    [DEMO_PICTURE.csv]: { uri: uri(require("../../../assets/demo/pictures/csv-preview.png")) },
    [DEMO_PICTURE.whiteboard]: { uri: uri(require("../../../assets/demo/pictures/whiteboard.jpg")) },
  };
}
