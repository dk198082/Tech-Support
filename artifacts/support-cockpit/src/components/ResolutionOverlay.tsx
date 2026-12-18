import { motion } from "framer-motion";
import { Case } from "../lib/types";
import { Switch } from "./ui/switch";
import { Label } from "./ui/label";
import { Button } from "./ui/button";

interface Props {
  caseData: Case;
  onClose: () => void;
}

export function ResolutionOverlay({ caseData, onClose }: Props) {
  return (
    <motion.div 
      initial={{ y: "100%" }}
      animate={{ y: 0 }}
      exit={{ y: "100%" }}
      transition={{ type: "spring", damping: 25, stiffness: 200 }}
      className="absolute inset-0 bg-white z-40 flex flex-col"
      data-testid="overlay-resolution"
    >
      <div className="h-[56px] px-6 border-b border-[#E5E5EA] flex items-center shrink-0 bg-[#F8F9FA]">
        <h2 className="font-bold text-lg text-foreground">RESOLVE CASE — {caseData.id}</h2>
      </div>
      
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        <div>
          <Label className="text-xs font-semibold text-muted-foreground uppercase mb-3 block">Resolution Type</Label>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1 border-primary text-primary bg-primary/5 hover:bg-primary/10">Resolved: Confirmed ✓</Button>
            <Button variant="outline" className="flex-1 text-muted-foreground hover:bg-[#F0F2F5]">Resolved: No Response</Button>
          </div>
        </div>

        <div>
          <Label className="text-xs font-semibold text-muted-foreground uppercase mb-2 block">Root Cause</Label>
          <select className="w-full h-10 px-3 rounded-md border border-[#E5E5EA] text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/50">
            <option>Hardware Failure ▾</option>
            <option>Software Bug</option>
            <option>User Error</option>
            <option>Configuration</option>
          </select>
        </div>

        <div>
          <Label className="text-xs font-semibold text-muted-foreground uppercase mb-2 block">Resolution Summary *</Label>
          <textarea 
            className="w-full h-24 p-3 rounded-md border border-[#E5E5EA] text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 resize-none"
            placeholder="Describe the final resolution..."
            required
          />
        </div>

        <div>
          <Label className="text-xs font-semibold text-muted-foreground uppercase mb-2 block">Solution Steps</Label>
          <div className="space-y-2 mb-2">
            <input className="w-full h-9 px-3 rounded-md border border-[#E5E5EA] text-sm focus:outline-none focus:ring-2 focus:ring-primary/50" placeholder="Step 1: Replace power supply" defaultValue="Step 1: Replace power supply" />
            <input className="w-full h-9 px-3 rounded-md border border-[#E5E5EA] text-sm focus:outline-none focus:ring-2 focus:ring-primary/50" placeholder="Step 2: Run diagnostic self-test" defaultValue="Step 2: Run diagnostic self-test" />
          </div>
          <Button variant="ghost" className="text-primary h-8 px-2 text-xs font-semibold hover:bg-primary/10">+ Add Step</Button>
        </div>

        <div className="space-y-4 pt-4 border-t border-[#E5E5EA]">
          <div className="flex items-center justify-between">
            <Label className="text-sm font-medium">Save to Knowledge Base</Label>
            <Switch defaultChecked />
          </div>
          <div className="flex items-center justify-between">
            <Label className="text-sm font-medium">Send Resolution Email</Label>
            <Switch defaultChecked />
          </div>
        </div>
      </div>

      <div className="p-4 border-t border-[#E5E5EA] bg-[#F8F9FA] shrink-0 flex justify-end gap-3">
        <Button variant="outline" onClick={onClose} data-testid="btn-cancel-resolve">Cancel</Button>
        <Button className="bg-[#34C759] hover:bg-[#28a745] text-white" onClick={onClose} data-testid="btn-confirm-resolve">✅ Confirm Resolution</Button>
      </div>
    </motion.div>
  );
}
