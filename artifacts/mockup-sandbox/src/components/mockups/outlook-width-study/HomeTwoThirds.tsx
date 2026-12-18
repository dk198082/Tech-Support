import { HomeContent } from "./_HomeContent";
import { OutlookShell } from "./_OutlookShell";

export function HomeTwoThirds() {
  return <OutlookShell width="twoThirds" linked={false}><HomeContent /></OutlookShell>;
}
