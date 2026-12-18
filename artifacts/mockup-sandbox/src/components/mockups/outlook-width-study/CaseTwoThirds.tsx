import { OutlookShell } from "./_OutlookShell";
import "./_group.css";
import "./_case.css";
import { CaseContent } from "./_CaseContent";

export function CaseTwoThirds() {
  return <OutlookShell width="twoThirds" linked><CaseContent layout="twoThirds" /></OutlookShell>;
}
