import { andropediaSupportEmail, type ProjectReceipt } from "@/lib/round-workflow";
export function ProjectFields({ stage, previous }: {
  stage:"round_one"|"final"; previous?:ProjectReceipt;
}) {
  return <>
    <p>Submit your team’s own solution to a problem within your registered domain.</p>
    <label className="field">Project title<input name="title" defaultValue={previous?.title} maxLength={120} required /></label>
    <label className="field">GitHub repository<input name="repo" type="url" defaultValue={previous?.repo_url ?? ""} maxLength={500} placeholder="https://github.com/team/project" /></label>
    {stage==="final" && <label className="field">Demo link (optional)<input name="demo" type="url" defaultValue={previous?.demo_url ?? ""} maxLength={500} /></label>}
      <label className="field">Google Drive or Google Slides link
        <input name="drive" type="url" defaultValue={(stage==="round_one" ? previous?.demo_url : previous?.drive_url) ?? ""} maxLength={1000}
          placeholder="https://drive.google.com/file/d/…/view" aria-describedby={`project-drive-help-${stage}`} required />
      </label>
      <p id={`project-drive-help-${stage}`}>{stage === "round_one" ?
        "Set General access to Anyone with the link (Viewer), then copy the link and open it in a private window to check that it works without signing in. Keep it accessible through evaluation. Use up to eight slides, including the cover. PDF is preferred." :
        <>Open your presentation or PDF and choose Share. Add <strong>{andropediaSupportEmail}</strong>
          {" "}as a Viewer, then choose Copy link and paste it here. Keep the file accessible through evaluation.</>}</p>
  </>;
}
