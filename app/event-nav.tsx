"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const sections = [["about","About"],["tracks","Tracks"],["timeline","Timeline"],["prizes","Prizes"],["faq","FAQ"]] as const;

export function EventNav({landing=false}:{landing?:boolean}) {
  const [open,setOpen]=useState(false);
  const [active,setActive]=useState("");
  const [scrolled,setScrolled]=useState(false);
  useEffect(()=>{
    if(!landing)return;
    let frame=0;
    function update(){
      frame=0;
      setScrolled(window.scrollY>48);
      let current="";
      for(const [id] of sections){
        const section=document.getElementById(id);
        if(section && section.getBoundingClientRect().top<=130)current=id;
      }
      setActive(current);
    }
    function schedule(){if(!frame)frame=requestAnimationFrame(update);}
    update();window.addEventListener("scroll",schedule,{passive:true});
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener("scroll",schedule);};
  },[landing]);
  return <header className={"topbar site-nav"+(landing?" landing-nav":"")+(scrolled||open?" solid":"")} onKeyDown={e=>{if(e.key==="Escape")setOpen(false);}}>
    <div className="shell nav">
      <Link className="brand" href="/"><span className="brand-mark" aria-hidden="true">A</span><span>Andropedia<small>SRM Ramapuram</small></span></Link>
      <button className="menu-toggle" type="button" aria-controls="main-links" aria-expanded={open} onClick={()=>setOpen(!open)}>☰ Menu</button>
      <nav id="main-links" aria-label="Main navigation" data-open={open} onClick={()=>setOpen(false)}>
        {sections.map(([id,label])=><Link key={id} href={"/#"+id} aria-current={active===id?"location":undefined}>{label}</Link>)}
        <Link href="/login">Team login</Link><Link className="button compact" href="/register">Register now</Link>
      </nav>
    </div>
  </header>;
}
