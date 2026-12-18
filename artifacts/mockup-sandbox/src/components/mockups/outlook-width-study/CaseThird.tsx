import { OutlookShell } from "./_OutlookShell";
import "./_group.css";
import "./_case.css";
import { CaseContent } from "./_CaseContent";

export function CaseThird() {
  return <OutlookShell width="third" linked><CaseContent layout="third" /></OutlookShell>;
}
