import * as React from "react";
import { useParams } from "./router";
import { matchPage, parseLocationPage, type PageParams } from "./routes";

interface Props {
  path: string;
  exact?: boolean;
  children: React.ReactNode | ((props: PageParams) => React.ReactNode);
}

/** The current page's params for `pattern` (see matchPage), or null when it isn't showing. */
export const usePageMatch = (pattern: string, exact = false) => matchPage(useParams().page, pattern, exact);

/** The location page currently showing (see parseLocationPage), if any. */
export const useLocationPage = () => parseLocationPage(useParams().page);

export default function Route({ path = "", exact = false, children }: Props) {
  const match = usePageMatch(path, exact);

  if (!match) return null;

  return typeof children === "function" ? children(match) : children;
}
