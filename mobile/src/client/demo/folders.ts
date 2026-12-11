// The demo computer's folders, for picking where a new space goes (GET /m/folders on the bridge),
// and the space a pick turns into.
import type { Folders, SpaceSummary, Workspace } from "../protocol";

export const DEMO_HOME = "/Users/demo";

type Tree = { [name: string]: Tree };

const leaf: Tree = {};
const project: Tree = { docs: leaf, scripts: leaf, src: leaf, test: leaf };

const TREE: Tree = {
  Users: {
    demo: {
      Desktop: leaf,
      Documents: { invoices: leaf, "tax-2025": leaf },
      Downloads: leaf,
      api: project,
      billing: project,
      core: project,
      data: { exports: leaf, notebooks: leaf, warehouse: project },
      docs: { guides: leaf, reference: leaf },
      infra: { ansible: leaf, terraform: leaf },
      playground: { "notes-app": project, sketches: leaf, "weekend-game": project },
      shop: project,
      web: project,
      "web-auth-refactor": project,
    },
  },
};

/** Where the demo's owner keeps projects besides home. */
const PLACES = [`${DEMO_HOME}/data`, `${DEMO_HOME}/playground`];

const parts = (path: string) => path.split("/").filter(Boolean);

/** One demo folder's listing, as the bridge answers; null when there is no such folder. */
export function demoFolders(path: string | undefined): Folders | null {
  const at = parts(path ?? DEMO_HOME);
  let node: Tree | undefined = TREE;
  for (const p of at) node = node?.[p];
  if (!node) return null;
  return {
    path: `/${at.join("/")}`,
    parent: at.length ? `/${at.slice(0, -1).join("/")}` : null,
    home: DEMO_HOME,
    folders: Object.keys(node).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })),
    places: PLACES,
  };
}

const COLORS = ["#22a99a", "#e3814f", "#5b8def", "#8b7cf6", "#3fae6a", "#d9649a"];

/** The space a folder becomes: called after the folder unless named, in the workspace on screen. */
export function demoSpace(n: number, folder: string, name: string | undefined, workspace: Workspace): SpaceSummary {
  return { id: `sp-phone-${n}`, name: name ?? (parts(folder).pop() || "/"), workspace, color: COLORS[n % COLORS.length]!, priority: 0, git: null, worktreeOf: null };
}
