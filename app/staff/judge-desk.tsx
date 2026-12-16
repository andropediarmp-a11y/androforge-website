"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage, json } from "@/lib/frontend";
import { textField } from "@/lib/round-frontend";
import type { StaffApi } from "./operations";
import Scanner from "./scanner";

type Stage="round_one"|"final";
type Lookup={
  team:{id:string;reference_id:string;name:string;track:string};
  round:{rubric:{name:string;weight:number}[]};
  scoringLocked: boolean;
  project:{id:string;title:string;repo_url:string|null;demo_url:string|null;drive_url?:string|null;file_name:string|null}|null;
  evaluation:{scores:Record<string,number>;remarks:string|null;finalized_at:string|null;weighted_score:number|null}|null;
};

export function JudgeDesk({request}:{request:StaffApi}) {
  const [stage,setStage]=useState<Stage>("final");
  const [result,setResult]=useState<Lookup>();
  const [camera,setCamera]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [receipt,setReceipt]=useState("");
  const evaluationHeading=useRef<HTMLHeadingElement>(null);
  const [scores,setScores]=useState<Record<string,string>>({});

  const lookup=useCallback(async(value:{teamId:string}|{passToken:string})=>{
    setCamera(false);setBusy(true);setError("");setNotice("");setReceipt("");setResult(undefined);
    try {
      const data=await request<Lookup>("round/judge/lookup",json({...value,stage}));
      setResult(data);
      setScores(Object.fromEntries(Object.entries(data.evaluation?.scores??{}).map(([name,score])=>[name,String(score)])));
    } catch(failure){setError(errorMessage(failure));}
    finally{setBusy(false);}
  },[request,stage]);
  useEffect(()=>{
    if(result)evaluationHeading.current?.focus();
  },[result]);
  const onScan=useCallback((code:string)=>{void lookup({passToken:code.trim()});},[lookup]);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!result?.project||busy)return;
    const form=new FormData(event.currentTarget);
    const finalize=((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null)?.value==="final";
    if(finalize&&!window.confirm("Finalize your evaluation? A finalized score cannot be edited here."))return;
    setBusy(true);setError("");setNotice("");
    try {
      await request("round/judge/evaluation",json({
        teamId:result.team.id,submissionId:result.project.id,stage,finalize,remarks:textField(form,"remarks"),
        scores:Object.fromEntries(Object.entries(scores).filter(([,score])=>score!=="").map(([name,score])=>[name,Number(score)])),
      }));
      setNotice(finalize?"Evaluation finalized.":"Draft saved.");
      if(finalize)setResult({...result,evaluation:{scores:{},remarks:textField(form,"remarks"),finalized_at:new Date().toISOString(),weighted_score:null}});
    }catch(failure){setError(errorMessage(failure));}
    finally{setBusy(false);}
  }

  const weighted=result?.round.rubric.reduce((acc,criterion)=>acc+Number(scores[criterion.name]||0)*criterion.weight/10,0);
  return <>
    <section className="panel stack">
      <h2>Judge workspace</h2>
      <label className="field">Judging round<select value={stage} disabled={busy} onChange={event=>{
        setStage(event.target.value as Stage);setResult(undefined);setCamera(false);setError("");setNotice("");setReceipt("");
      }}><option value="final">Event final</option><option value="round_one">Round 1</option></select></label>
      <div className="entry-controls">
        <div className="stack scan-area">
          {camera&&<Scanner onScan={onScan}/>}
          <button className="button secondary" disabled={busy} onClick={()=>setCamera(!camera)}>{camera?"Stop camera":"Scan team QR"}</button>
        </div>
        <form className="stack" onSubmit={event=>{
          event.preventDefault();void lookup({teamId:textField(new FormData(event.currentTarget),"team")});
        }}>
          <label className="field">Manual team reference<input name="team" required/></label>
          <button className="button green" disabled={busy}>Find assigned team</button>
        </form>
      </div>
    </section>
    {error&&<p className="notice error" role="alert">{error}</p>}
    {notice&&<p className="notice success" role="status">{notice}</p>}
    {result&&<section className="panel stack jump-target" id="evaluation">
      <h2 ref={evaluationHeading} tabIndex={-1}>{result.team.name}</h2><p>{result.team.reference_id} · {result.team.track}</p>
      {result.project?<div className="stack">
        <h3>{result.project.title}</h3>
        <div className="actions">
          {result.project.drive_url&&<a href={result.project.drive_url} target="_blank" rel="noreferrer">Open presentation in Google Drive</a>}
          {result.project.repo_url&&<a href={result.project.repo_url} target="_blank" rel="noreferrer">GitHub repository</a>}
          {result.project.demo_url&&<a href={result.project.demo_url} target="_blank" rel="noreferrer">{stage === "round_one" ? "Open presentation in Google Drive" : "Demo"}</a>}
          {result.project.file_name&&<button className="button secondary compact" onClick={async()=>{
            try{const value=await request<{url:string}>("round/judge/presentation",json({stage,teamId:result.team.id,submissionId:result.project?.id}));setReceipt(value.url);}
            catch(failure){setError(errorMessage(failure));}
          }}>Get presentation link</button>}
          {receipt&&<a href={receipt} target="_blank" rel="noreferrer">Download (60 seconds)</a>}
        </div>
      </div>:<p>This team has no submission for this round.</p>}
      <form className="stack" onSubmit={submit} key={stage+result.team.id}>
        <fieldset className="stack" disabled={busy||result.scoringLocked||!result.project||!!result.evaluation?.finalized_at}>
          <legend>Your evaluation</legend>
          <div className="field-grid">{result.round.rubric.map(criterion=><label className="field" key={criterion.name}>
            {criterion.name} / 10 ({criterion.weight}%)<input type="number" min="0" max="10" step="1" value={scores[criterion.name]??""}
              onChange={event=>setScores(current=>({...current,[criterion.name]:event.target.value}))}/>
          </label>)}</div>
          <label className="field">Judge remarks<textarea name="remarks" maxLength={2500} defaultValue={result.evaluation?.remarks??""}/></label>
          <p>Weighted score {weighted?.toFixed(2)} / 100</p>
          <div className="actions"><button className="button secondary" value="draft">Save draft</button>
            <button className="button green" value="final">Finalize evaluation</button></div>
        </fieldset>
        {result.evaluation?.finalized_at&&<p role="status">Your evaluation is finalized.</p>}
        {result.scoringLocked&&<p>Round 1 scores are locked after results are published.</p>}
      </form>
    </section>}
  </>;
}
