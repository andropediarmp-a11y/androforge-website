import type { ProjectReceipt } from "@/lib/round-workflow";
import { UploadChallenge } from "./upload-challenge";

export function ProjectFields({ maxBytes, stage, previous }: {
  maxBytes:number; stage:"round_one"|"final"; previous?:ProjectReceipt;
}) {
  return <>
    <label className="field">Project title<input name="title" defaultValue={previous?.title} maxLength={120} required /></label>
    <label className="field">GitHub repository<input name="repo" type="url" defaultValue={previous?.repo_url ?? ""} maxLength={500} placeholder="https://github.com/team/project" /></label>
    {stage==="final" && <label className="field">Demo link (optional)<input name="demo" type="url" defaultValue={previous?.demo_url ?? ""} maxLength={500} /></label>}
    <label className="field upload">Presentation <small>PPTX or PDF, up to {maxBytes / 1_000_000} MB</small>
      <input type="file" name="presentation" accept=".pptx,.pdf" />
    </label>
    {stage==="round_one" && <p>Use up to eight slides, including the cover. PDF is preferred.</p>}
    {previous?.file_name && <p>Current presentation: {previous.file_name}. Upload a file to replace it in the next revision.</p>}
    <UploadChallenge />
  </>;
}
