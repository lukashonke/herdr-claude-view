// Icons the chat and screen views use beyond the shared set in src/ui/icons.ts (Lucide, one file
// per icon), and the icon for each kind of tool call.
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import ArrowRight from "lucide-react-native/icons/arrow-right";
import Bot from "lucide-react-native/icons/bot";
import Brain from "lucide-react-native/icons/brain";
import BookOpen from "lucide-react-native/icons/book-open";
import CornerDownLeft from "lucide-react-native/icons/corner-down-left";
import Eraser from "lucide-react-native/icons/eraser";
import FilePen from "lucide-react-native/icons/file-pen";
import FileText from "lucide-react-native/icons/file-text";
import Globe from "lucide-react-native/icons/globe";
import ListChecks from "lucide-react-native/icons/list-checks";
import Search from "lucide-react-native/icons/search";
import Send from "lucide-react-native/icons/send";
import Terminal from "lucide-react-native/icons/terminal";
import Wrench from "lucide-react-native/icons/wrench";
import ZoomIn from "lucide-react-native/icons/zoom-in";
import ZoomOut from "lucide-react-native/icons/zoom-out";

import type { IconComponent } from "@/ui";
import type { ToolKind } from "./tools";

export const ChatIcons = { ArrowLeft, ArrowRight, Bot, Brain, CornerDownLeft, Eraser, ZoomIn, ZoomOut } as const;

export const KIND_ICON: Record<ToolKind | "thinking", IconComponent> = {
  command: Terminal,
  read: FileText,
  edit: FilePen,
  search: Search,
  web: Globe,
  skill: BookOpen,
  todo: ListChecks,
  message: Send,
  agent: Bot,
  tool: Wrench,
  thinking: Brain,
};
