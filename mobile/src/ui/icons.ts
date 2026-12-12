// The app's icon set: Lucide, imported one file per icon (the package's index would pull every
// icon into the bundle). Add icons here and use them through <Icon icon={Icons.X} />.
import AlertCircle from "lucide-react-native/icons/circle-alert";
import AlertTriangle from "lucide-react-native/icons/triangle-alert";
import Archive from "lucide-react-native/icons/archive";
import ArrowLeftRight from "lucide-react-native/icons/arrow-left-right";
import ArrowDown from "lucide-react-native/icons/arrow-down";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import Camera from "lucide-react-native/icons/camera";
import Check from "lucide-react-native/icons/check";
import CheckCheck from "lucide-react-native/icons/check-check";
import CheckCircle from "lucide-react-native/icons/circle-check";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import ChevronsUpDown from "lucide-react-native/icons/chevrons-up-down";
import CircleStop from "lucide-react-native/icons/circle-stop";
import AtSign from "lucide-react-native/icons/at-sign";
import ClipboardPaste from "lucide-react-native/icons/clipboard-paste";
import CodeXml from "lucide-react-native/icons/code-xml";
import Columns2 from "lucide-react-native/icons/columns-2";
import Copy from "lucide-react-native/icons/copy";
import Download from "lucide-react-native/icons/download";
import CornerDownRight from "lucide-react-native/icons/corner-down-right";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import EyeOff from "lucide-react-native/icons/eye-off";
import FlaskConical from "lucide-react-native/icons/flask-conical";
import GitBranch from "lucide-react-native/icons/git-branch";
import CornerLeftUp from "lucide-react-native/icons/corner-left-up";
import Folder from "lucide-react-native/icons/folder";
import FolderPlus from "lucide-react-native/icons/folder-plus";
import House from "lucide-react-native/icons/house";
import ImageIcon from "lucide-react-native/icons/image";
import ImageOff from "lucide-react-native/icons/image-off";
import ImagePlus from "lucide-react-native/icons/image-plus";
import Images from "lucide-react-native/icons/images";
import Inbox from "lucide-react-native/icons/inbox";
import Info from "lucide-react-native/icons/info";
import Laptop from "lucide-react-native/icons/laptop";
import Layers from "lucide-react-native/icons/layers";
import Loader from "lucide-react-native/icons/loader-circle";
import PanelLeft from "lucide-react-native/icons/panel-left";
import Mail from "lucide-react-native/icons/mail";
import MailOpen from "lucide-react-native/icons/mail-open";
import MessageSquare from "lucide-react-native/icons/message-square";
import Monitor from "lucide-react-native/icons/monitor";
import Pin from "lucide-react-native/icons/pin";
import Pencil from "lucide-react-native/icons/pencil";
import Plus from "lucide-react-native/icons/plus";
import QrCode from "lucide-react-native/icons/scan-qr-code";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import Search from "lucide-react-native/icons/search";
import SearchX from "lucide-react-native/icons/search-x";
import Send from "lucide-react-native/icons/send";
import Settings from "lucide-react-native/icons/settings";
import ShieldCheck from "lucide-react-native/icons/shield-check";
import Sparkle from "lucide-react-native/icons/sparkle";
import Sparkles from "lucide-react-native/icons/sparkles";
import SlidersHorizontal from "lucide-react-native/icons/sliders-horizontal";
import Square from "lucide-react-native/icons/square";
import Terminal from "lucide-react-native/icons/square-terminal";
import Trash from "lucide-react-native/icons/trash-2";
import Wifi from "lucide-react-native/icons/wifi";
import WifiOff from "lucide-react-native/icons/wifi-off";
import X from "lucide-react-native/icons/x";

export const Icons = {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Camera,
  Check,
  CheckCheck,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CircleStop,
  AtSign,
  ClipboardPaste,
  CodeXml,
  Columns2,
  Copy,
  Download,
  CornerDownRight,
  Ellipsis,
  EyeOff,
  FlaskConical,
  CornerLeftUp,
  Folder,
  FolderPlus,
  GitBranch,
  House,
  Image: ImageIcon,
  ImageOff,
  ImagePlus,
  Images,
  Inbox,
  Info,
  Laptop,
  Layers,
  Loader,
  Mail,
  MailOpen,
  MessageSquare,
  Monitor,
  PanelLeft,
  Pin,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  SearchX,
  Send,
  Settings,
  ShieldCheck,
  Sparkle,
  Sparkles,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash,
  Wifi,
  WifiOff,
  X,
} as const;

export type IconComponent = (typeof Icons)[keyof typeof Icons];
