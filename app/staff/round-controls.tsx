"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { errorMessage, json } from "@/lib/frontend";
import { textField } from "@/lib/round-frontend";
import type { RoundPaymentTerms } from "@/lib/round-workflow";
import { tracks } from "@/lib/workflow";
import type { StaffApi } from "./operations";
import { RoundReviewDesk } from "./round-review-desk";

type Settings = {
  payment:RoundPaymentTerms|null; problems:Partial<Record<(typeof tracks)[number],string>>;
  max_presentation_bytes:number;final_opens_at:string|null;final_closes_at:string|null;
};
type Stage = "round_one"|"final";
type JudgeSummary = {
  config:{rubric:{name:string;weight:number}[];opens_at:string;closes_at:string}|null;
  totals:{team_id:string;name:string;assigned:number;finalized:number;average:number|null}[];
  judges:{user_id:string}[];
};
const suggested = "Innovation | 25\nTechnical implementation | 25\nFeasibility | 15\nProblem relevance | 15\nCost efficiency | 10\nPresentation | 10";

function localDate(value?:string|null) {
  return value ? new Date(Date.parse(value)+330*60000).toISOString().slice(0,16):"";
}
function ist(value:string) {
  return value ? value+":00+05:30" : null;
}

export function RoundControls({request,scoresOnly=false}:{request:StaffApi;scoresOnly?:boolean}) {
  const [settings,setSettings]=useState<Settings>();
  const [stage,setStage]=useState<Stage>("final");
  const [summary,setSummary]=useState<JudgeSummary>();
  const [revision,setRevision]=useState(0);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    if(scoresOnly)return;
    let current=true;
    void request<Settings>("round/admin/settings").then(value=>{if(current)setSettings(value);})
      .catch(failure=>{if(current)setError(errorMessage(failure));});
    return()=>{current=false;};
  },[request,revision,scoresOnly]);

  useEffect(()=>{
    let current=true;
    void request<JudgeSummary>("round/admin/judging?stage="+stage).then(value=>{if(current)setSummary(value);})
      .catch(failure=>{if(current)setError(errorMessage(failure));});
    return()=>{current=false;};
  },[stage,request,revision]);

  async function act(path:string,data:unknown,success:string) {
    setBusy(true);setError("");setNotice("");
    try{await request(path,json(data));setNotice(success);setRevision(value=>value+1);}
    catch(failure){setError(errorMessage(failure));}
    finally{setBusy(false);}
  }

  function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const field=(name:string)=>textField(form,name);
    void act("round/admin/settings",{
      payment:field("fee")?{
        feePaise:Math.round(Number(field("fee"))*100),basis:field("basis"),
        platformFeePaise:Math.round(Number(field("platformFee"))*100),
        upiId:field("upi"),payee:field("payee"),refund:field("refund"),
      }:null,
      problems:Object.fromEntries(tracks.map(track=>[track,field(track)])),
      max_presentation_bytes:Math.round(Number(field("size"))*1_000_000),
      final_opens_at:ist(field("finalOpen")),final_closes_at:ist(field("finalClose")),
    },"Round settings saved.");
  }

  function exportScores() {
    if(!summary)return;
    const cell=(value:unknown)=>{
      const text=String(value??"");
      return '"'+(/^[\s]*[=+\-@]/.test(text)?"'"+text:text).replaceAll('"','""')+'"';
    };
    const rows=summary.totals.map(item=>[item.team_id,item.name,item.assigned,item.finalized,item.average].map(cell).join(","));
    const file=new Blob([["Team ID,Team,Assigned,Finalized,Mean score",...rows].join("\r\n")],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(file);
    const link=document.createElement("a");link.href=url;link.download="judging-"+stage+".csv";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
  }

  return <>
    {error&&<p className="notice error" role="alert">{error}</p>}
    {notice&&<p className="notice success" role="status">{notice}</p>}
    {!scoresOnly&&<>
    <details className="panel">
      <summary>Round 1, payments and event submissions</summary>
      {settings&&<form className="stack settings-form" key={revision} onSubmit={save}>
        <h3>Round 1 problem statements</h3>
        {tracks.map(track=><label className="field" key={track}>{track}<textarea name={track} maxLength={8000} defaultValue={settings.problems[track]} /></label>)}
        <h3>Invited-team payment terms</h3>
        <p>Enter approved amounts and refund terms before publishing results. The terms are copied to invitations when results are published.</p>
        <div className="field-grid">
          <label className="field">Registration fee (INR)<input name="fee" type="number" min=".01" max="5000000" step=".01" defaultValue={settings.payment?settings.payment.feePaise/100:""} /></label>
          <label className="field">Platform fee per team (INR)<input name="platformFee" type="number" min="0" max="21474836.47" step=".01" defaultValue={(settings.payment?.platformFeePaise??0)/100} /></label>
          <label className="field">Fee applies per<select name="basis" defaultValue={settings.payment?.basis??"team"}><option value="team">Team</option><option value="member">Member</option></select></label>
          <label className="field">UPI ID<input name="upi" maxLength={120} defaultValue={settings.payment?.upiId}/></label>
          <label className="field">Beneficiary<input name="payee" maxLength={120} defaultValue={settings.payment?.payee}/></label>
        </div>
        <label className="field">Refund policy<textarea name="refund" maxLength={4000} defaultValue={settings.payment?.refund}/></label>
        <h3>Presentation uploads and final submission window</h3>
        <div className="field-grid">
          <label className="field">Maximum presentation size (MB)<input type="number" name="size" min=".1" max="20" step=".1" required defaultValue={settings.max_presentation_bytes/1_000_000}/></label>
          <label className="field">Final submissions open (IST)<input type="datetime-local" name="finalOpen" defaultValue={localDate(settings.final_opens_at)}/></label>
          <label className="field">Final submissions close (IST)<input type="datetime-local" name="finalClose" defaultValue={localDate(settings.final_closes_at)}/></label>
        </div>
        <button className="button green" disabled={busy}>Save round settings</button>
      </form>}
    </details>
    <RoundReviewDesk request={request} />
    <details className="panel">
      <summary>Team access recovery</summary>
      <form className="stack settings-form" onSubmit={event=>{
        event.preventDefault();
        const teamId=textField(new FormData(event.currentTarget),"team");
        if(window.confirm("Reset this team's private code and email a replacement to the captain?"))
          void act("round/admin/reset-code",{teamId},"Replacement code queued for the captain. Previous sessions were revoked.");
      }}>
        <label className="field">Team reference<input name="team" required/></label>
        <button className="button secondary compact" disabled={busy}>Reset team code</button>
      </form>
    </details>
    </>}
    {scoresOnly && <p className="notice">Organizer Round 1 rankings and selection are available in <Link href="/staff/reviews#round-one-reviews">Round 1 evaluations</Link>.</p>}
    <details className="panel" open={scoresOnly || undefined}>
      <summary>Judge rubrics, assignments and scores</summary>
      <div className="stack settings-form">
        <label className="field">Judging round<select value={stage} onChange={event=>{setSummary(undefined);setStage(event.target.value as Stage);}}>
          <option value="round_one">Round 1</option><option value="final">Event final</option>
        </select></label>
        {summary&&<form className="stack" key={stage+revision} onSubmit={event=>{
          event.preventDefault();
          const form=new FormData(event.currentTarget);
          const rubric=textField(form,"rubric").split("\n").filter(Boolean).map(line=>{
            const [name,weight]=line.split("|");return {name:name.trim(),weight:Number(weight)};
          });
          void act("round/admin/rubric",{stage,rubric,opens:ist(textField(form,"opens")),closes:ist(textField(form,"closes"))},"Rubric saved.");
        }}>
          <label className="field">Criteria and weights (name | weight, one per line)<textarea name="rubric" required
            defaultValue={summary.config?.rubric.map(item=>item.name+" | "+item.weight).join("\n")??suggested}/></label>
          <div className="field-grid">
            <label className="field">Judging opens (IST)<input name="opens" type="datetime-local" required defaultValue={localDate(summary.config?.opens_at)}/></label>
            <label className="field">Judging closes (IST)<input name="closes" type="datetime-local" required defaultValue={localDate(summary.config?.closes_at)}/></label>
          </div>
          <p>Weights must total 100. The first assignment freezes the rubric and judging window.</p>
          <button className="button green" disabled={busy}>Save rubric and window</button>
        </form>}
        {summary?.judges.length ? <form className="stack" onSubmit={event=>{
          event.preventDefault();const form=new FormData(event.currentTarget);
          void act("round/admin/assign-judge",{stage,teamId:textField(form,"team"),judgeId:textField(form,"judge")},"Judge assigned.");
        }}>
          <label className="field">Judge account<select name="judge" required>{summary.judges.map(judge=><option key={judge.user_id}>{judge.user_id}</option>)}</select></label>
          <label className="field">Assigned team reference<input name="team" required/></label>
          <button className="button secondary" disabled={busy||!summary.config}>Assign judge</button>
        </form> : <p>Provision staff accounts with the judge role to assign evaluations.</p>}
        {summary && summary.totals.length === 0 && <p>No judges have been assigned to teams for this round.</p>}
        {!!summary?.totals.length&&<>
          <div className="table-scroll"><table><thead><tr><th>Team</th><th>Assigned</th><th>Finalized</th><th>Mean / 100</th></tr></thead><tbody>
            {[...summary.totals].sort((a,b)=>(b.average??-1)-(a.average??-1)).map(item=><tr key={item.team_id}><th scope="row">{item.name}<small>{item.team_id}</small></th>
              <td>{item.assigned}</td><td>{item.finalized}</td><td>{item.average??"—"}</td></tr>)}
          </tbody></table></div>
          <button className="button secondary compact" onClick={exportScores}>Export judging scores (CSV)</button>
          <form className="stack" onSubmit={event=>{
            event.preventDefault();const form=new FormData(event.currentTarget);
            if(window.confirm("Reopen this judge's finalized evaluation and record the reason?"))
              void act("round/admin/reopen-evaluation",{stage,teamId:textField(form,"team"),
                judgeId:textField(form,"judge"),reason:textField(form,"reason")},"Evaluation reopened.");
          }}>
            <h3>Correct a finalized evaluation</h3>
            <div className="field-grid">
              <label className="field">Judge account<select name="judge" required>{summary.judges.map(judge=><option key={judge.user_id}>{judge.user_id}</option>)}</select></label>
              <label className="field">Team reference<input name="team" required/></label>
            </div>
            <label className="field">Reason<textarea name="reason" maxLength={500} required/></label>
            <button className="button secondary compact" disabled={busy}>Reopen evaluation</button>
          </form>
        </>}
      </div>
    </details>
  </>;
}
