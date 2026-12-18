import { HomeContent } from "./_HomeContent";
import { OutlookShell } from "./_OutlookShell";

export function HomeThird() {
  return <OutlookShell width="third" linked={false}><HomeContent /></OutlookShell>;
}
