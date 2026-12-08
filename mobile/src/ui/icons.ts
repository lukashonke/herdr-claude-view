// The app's icon set: Lucide, imported one file per icon (the package's index would pull every
// icon into the bundle). Add icons here and use them through <Icon icon={Icons.X} />.
import AlertCircle from "lucide-react-native/icons/circle-alert";
import AlertTriangle from "lucide-react-native/icons/triangle-alert";
import ArrowDown from "lucide-react-native/icons/arrow-down";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import Check from "lucide-react-native/icons/check";
import CheckCircle from "lucide-react-native/icons/circle-check";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import ClipboardPaste from "lucide-react-native/icons/clipboard-paste";
import Copy from "lucide-react-native/icons/copy";
import Inbox from "lucide-react-native/icons/inbox";
import Info from "lucide-react-native/icons/info";
import Laptop from "lucide-react-native/icons/laptop";
import Loader from "lucide-react-native/icons/loader-circle";
import MessageSquare from "lucide-react-native/icons/message-square";
import Monitor from "lucide-react-native/icons/monitor";
import Pin from "lucide-react-native/icons/pin";
import Plus from "lucide-react-native/icons/plus";
import QrCode from "lucide-react-native/icons/scan-qr-code";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import Search from "lucide-react-native/icons/search";
import Send from "lucide-react-native/icons/send";
import Settings from "lucide-react-native/icons/settings";
import Sparkles from "lucide-react-native/icons/sparkles";
import Square from "lucide-react-native/icons/square";
import Terminal from "lucide-react-native/icons/square-terminal";
import Trash from "lucide-react-native/icons/trash-2";
import Wifi from "lucide-react-native/icons/wifi";
import WifiOff from "lucide-react-native/icons/wifi-off";
import X from "lucide-react-native/icons/x";

export const Icons = {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Inbox,
  Info,
  Laptop,
  Loader,
  MessageSquare,
  Monitor,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  Square,
  Terminal,
  Trash,
  Wifi,
  WifiOff,
  X,
} as const;

export type IconComponent = (typeof Icons)[keyof typeof Icons];
