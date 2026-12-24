import { queryOptions } from "@tanstack/react-query";
import { getTags, getTagsReport } from "./tags.api";
export const tagsQueryOptions = () =>
  queryOptions({ queryKey: ["tags"], queryFn: getTags, staleTime: 5 * 60_000 });
export const tagsReportQueryOptions = (period: string) =>
  queryOptions({ queryKey: ["tags", "report", period], queryFn: () => getTagsReport(period) });
