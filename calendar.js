/* =====================================================================
   IV Workspace — Calendar
   ---------------------------------------------------------------------
   A separate feature from the bulletin: National plans the year in five
   steps (Themes, National events, Regional events, Required initiatives,
   Review), each region confirms it, adds its own themes and events, and
   marks things done. Everyone sees the same colors per work stream.

   Loaded after the main app script in index.html and uses its globals
   ($, esc, db, REGIONS, MONTHS, MSHORT, state, NAT, ANA, myRole,
   myRegion, myCal, myCalLead, currentUser, isAdmin, lockedRegion,
   switchRegion, setNational, closeDrawer, renderDrawer,
   applyRegionGate, serverNow, regionBySlot).

   Firestore (see firestore.rules for who can do what):
     calitems/{id}      one item: theme or event. slot null = National's,
                        slot 1-7 = a region's own item.
                        {year, title, v, type, step, s, e, slot,
                         regions (null = all), centers {slot:[names]},
                         shifts {slot:{s,e,why}}, skip {slot:true},
                         freq, bulletin, notes, done {at,by,name}}
     calregion/{year_slot}  a region's year: {year, slot,
                         done {itemId:{at,by,name}}, centers {itemId:[..]},
                         confirmed {at,by,name}}
     calrequests/{id}   a region's suggested change to a National item:
                        {year, slot, itemId, itemTitle, kind, s, e, why,
                         status open|approved|declined, reply, ...}
     calsettings/main   {verts:[{k,label,color,security}],
                         plans {year:{shared,sharedAt}}}

   Calendar access is its own setting on the role doc:
     cal: none | view | edit | national   (admins are always national)
     calLead: true  a region lead who can give View or Edit calendar
                    access to people in their own region.
   ===================================================================== */
var CAL={
  active:false, slot:null, year:null, tab:"dash", step:"theme", view:"year", m:0, vert:"", tf:"open",
  items:{}, regs:{}, reqs:{}, settings:null, subs:[], subKey:"", centers:{}, people:null, pending:null,
  msg:"", undo:null, pend:{}, moved:null, busy:false, err:""
};
var CAL_VERTS=[
  {k:"iv", label:"IV", color:"#1d4a7f"},
  {k:"youth", label:"Youth", color:"#7c3aed"},
  {k:"ss", label:"Safety & Security", color:"#c2410c", security:true},
  {k:"dmt", label:"DMT", color:"#0f766e"},
  {k:"tech", label:"Technology", color:"#0369a1"}
];
/* Kinds of calendar item; anything unknown or missing counts as an Initiative. */
var CAL_TYPES={initiative:"Initiative", training:"Training", event:"Event", meeting:"Meeting"};
function calType(it){ var t=(it && it.type)||""; return CAL_TYPES[t]? t : "initiative"; }
function calTypeOk(it){ return !CAL.ftype || calType(it)===CAL.ftype; }
var CAL_STEPS=[
  ["theme","Themes","Themes for a month or a stretch of months. Every region sees them."],
  ["national","National events","Events National runs itself, like national meetings and retreats."],
  ["regional","Regional events","Events each region runs, for all regions or chosen ones."],
  ["required","Required initiatives","What every region must do, and how often."],
  ["review","Review","Check the whole plan, share it with the regions, and see who has confirmed."]
];
var CAL_RSTEPS=[
  ["theme","Themes","National themes, plus any your region adds."],
  ["national","National events","Run by National. You can choose your centers or suggest a change."],
  ["regional","Regional events","Events from National for your region, plus your own, like camps."],
  ["required","Required initiatives","What every region must do this year."],
  ["review","Review & confirm","Check your calendar, then confirm it for your region."]
];
var CAL_RSHORT={1:"CUS",2:"MW",3:"NE",4:"SE",5:"SW",6:"W",7:"FL"};

/* ---------- access ---------- */
function calLevel(){
  if(!myRole) return "none";
  if(isAdmin()) return "national";
  var c=(typeof myCal!=="undefined" && myCal)? myCal : "view";
  return ["none","view","edit","national"].indexOf(c)>=0? c : "view";
}
function calOn(){ return calLevel()!=="none"; }
function calNat(){ return calLevel()==="national"; }
/* Can this user change the given region's calendar (its own items,
   done marks, centers, confirmation, requests)? */
function calCanEditSlot(slot){
  if(calNat()) return true;
  if(calLevel()!=="edit" || !slot) return false;
  return canSeeRegion(slot);
}
function calIsLead(){ return !isAdmin() && !!(typeof myCalLead!=="undefined" && myCalLead) && !!lockedRegion(); }
function calBroad(){ return calNat() || !regionLimited(); } /* may read every region's data */

/* ---------- small helpers ---------- */
function calVerts(){ var v=CAL.settings && Array.isArray(CAL.settings.verts) && CAL.settings.verts.length? CAL.settings.verts : CAL_VERTS; return v; }
function calV(k){ var l=calVerts(); for(var i=0;i<l.length;i++) if(l[i].k===k) return l[i]; return {k:k||"", label:k||"Other", color:"#64748b"}; }
function calToday(){ var n=new Date(); return {y:n.getFullYear(), m:n.getMonth(), d:n}; }
function calRegLabel(s){ return regionBySlot(+s).label; }
function calPlan(y){ var p=CAL.settings && CAL.settings.plans && CAL.settings.plans[String(y)]; return p||{}; }
function calShared(y){ return !!calPlan(y).shared; }
function calName(){ return currentUser? (currentUser.displayName || (currentUser.email||"").split("@")[0]) : ""; }
function calStamp(){ return {at:new Date().toISOString(), by:(currentUser && currentUser.uid)||"", name:calName()}; }
function calWhen(iso){ if(!iso) return ""; var d=new Date(iso); return isNaN(d)? "" : MSHORT[d.getMonth()]+" "+d.getDate(); }
function calSpan(s,e){ return s===e? MONTHS[s] : MSHORT[s]+" – "+MSHORT[e]; }
/* One item as the calendar shows it right now, unsaved changes included. */
function calItem(id){
  var it=CAL.items[id], p=CAL.pend[id];
  if(p && p.add){ var a={id:id, _new:true}; Object.keys(p.d).forEach(function(k){ a[k]=p.d[k]; }); return a; }
  if(!it || (p && p.del)) return null;
  if(p && p.d){ var m={}; Object.keys(it).forEach(function(k){ m[k]=it[k]; }); Object.keys(p.d).forEach(function(k){ m[k]=p.d[k]; }); return m; }
  return it;
}
function calItemsOf(y){ var out=[]; Object.keys(CAL.items).forEach(function(id){ var it=CAL.items[id], p=CAL.pend[id];
    if(p && p.del) return;
    if(p && p.d){ var m={}; Object.keys(it).forEach(function(k){ m[k]=it[k]; }); Object.keys(p.d).forEach(function(k){ m[k]=p.d[k]; }); it=m; }
    if(it.year===y) out.push(it); });
  /* items added in this session, not saved yet */
  Object.keys(CAL.pend).forEach(function(id){ var p=CAL.pend[id]; if(p.add && p.d.year===y){ var m={id:id, _new:true}; Object.keys(p.d).forEach(function(k){ m[k]=p.d[k]; }); out.push(m); } }); return out.sort(function(a,b){ return a.s-b.s || a.e-b.e || String(a.title).localeCompare(String(b.title)); }); }
function calReg(y,slot){ return CAL.regs[y+"_"+slot] || {}; }
function calNatRun(it){ return it.slot==null && it.step==="national"; }
/* Does this item belong on the region's calendar? */
function calApplies(it, r){
  if(it.slot!=null) return it.slot===r;
  if(it.skip && it.skip[r]) return false;
  return !it.regions || it.regions.indexOf(r)>=0;
}
function calRegionsOf(it){ return REGIONS.map(function(x){ return x.slot; }).filter(function(r){ return calApplies(it, r); }); }
/* National items reach a region only once National shares the plan. */
function calVisibleTo(it, r){ return calApplies(it, r) && (it.slot!=null || calShared(it.year)); }
/* Months as shown: a region's approved shift, else a move not saved yet, else the saved months. */
function calSE(it){ var p=CAL.pend[it.id]; return p? {s:p.s, e:p.e, pending:true} : {s:it.s, e:it.e}; }
function calEff(it, r){ var sh=r && it.shifts && it.shifts[r]; return sh? {s:+sh.s, e:+sh.e, shifted:true, why:sh.why||""} : calSE(it); }
function calPendCount(){ return Object.keys(CAL.pend).length; }
function calPendLine(id){
  var p=CAL.pend[id];
  if(p.add) return 'Added '+esc(p.title)+' ('+calSpan(p.s,p.e)+')';
  if(p.del) return 'Deleted '+esc(p.title);
  if(p.d) return 'Edited '+esc(p.title)+(p.s!==p.s0 || p.e!==p.e0? ': '+calSpan(p.s0,p.e0)+' \u2192 '+calSpan(p.s,p.e) : '');
  return esc(p.title)+': '+calSpan(p.s0,p.e0)+' \u2192 '+calSpan(p.s,p.e);
}
function calPendBar(){
  var ids=Object.keys(CAL.pend); if(!ids.length) return '';
  return '<div class="c2-moved cal-pend"><div><b>'+ids.length+' change'+(ids.length===1? '' : 's')+' not saved yet</b><small>'+ids.map(calPendLine).join(' \u00b7 ')+'</small></div>'+
    '<span class="cal-pb"><button type="button" class="btn primary small" id="cal-psave">Save</button>'+(calCanShare()? '<button type="button" class="btn small" id="cal-pshare">Share for approval</button>' : '')+'<button type="button" class="btn small" id="cal-pdisc">Discard</button></span></div>';
}
/* Stage a change: nothing is written until Save (or Share for approval). */
var calNewSeq=0;
function calStage(id, it, d, del){
  var prev=CAL.pend[id]||{};
  if(del){ var b0=CAL.items[id]||it; if(prev.add) delete CAL.pend[id]; else CAL.pend[id]={del:true, title:b0.title, s:b0.s, e:b0.e, s0:b0.s, e0:b0.e}; return; }
  if(!id){ id="new_"+Date.now()+"_"+(++calNewSeq); CAL.pend[id]={add:true, d:d, title:d.title, s:d.s, e:d.e, s0:d.s, e0:d.e}; return; }
  if(prev.add){ prev.d=d; prev.title=d.title; prev.s=d.s; prev.e=d.e; return; }
  var base=CAL.items[id]||it;
  CAL.pend[id]={d:d, title:d.title, s:d.s, e:d.e, s0:base.s, e0:base.e};
}
function calSavePend(){
  var ids=Object.keys(CAL.pend); if(!ids.length) return Promise.resolve();
  var b=db.batch(), who=(currentUser && currentUser.email)||"";
  ids.forEach(function(id){ var p=CAL.pend[id], ref;
    if(p.del){ b.delete(db.collection("calitems").doc(id)); return; }
    var d={}; if(p.d) Object.keys(p.d).forEach(function(k){ d[k]=p.d[k]; });
    d.s=p.s; d.e=p.e; d.updatedAt=serverNow(); d.updatedBy=who;
    if(p.add){ d.createdAt=serverNow(); b.set(db.collection("calitems").doc(), d); }
    else b.set(db.collection("calitems").doc(id), d, {merge:true});
  });
  var n=ids.length;
  return b.commit().then(function(){ CAL.pend={}; CAL.moved=null; CAL.msg='\u2713 Saved '+n+' change'+(n===1? '' : 's')+'.'; calRender(); }).catch(function(e){ calErr(e); throw e; });
}
/* A region's changes can go to National as change requests instead of
   being saved straight away ("Share for approval"); National approves
   them on its Requests tab. National itself has no one to ask. */
function calCanShare(){ return !!CAL.slot && !calNat(); }
function calSharePend(){
  var ids=Object.keys(CAL.pend); if(!ids.length) return Promise.resolve();
  var n=ids.length, jobs=ids.map(function(id){ var p=CAL.pend[id], it=CAL.items[id]||{};
    var kind= p.add? "add" : p.del? "delete" : p.d? "edit" : "move";
    var q={year:(p.d && p.d.year)||it.year||CAL.year, slot:CAL.slot, itemId: p.add? "" : id, itemTitle:p.title||it.title||"", kind:kind, s:p.s, e:p.e, note:"", why:"Changed on the calendar", status:"open",
      at:new Date().toISOString(), by:(currentUser && currentUser.uid)||"", byName:calName(), createdAt:serverNow()};
    if(p.d) q.d=p.d;
    return db.collection("calrequests").add(q); });
  return Promise.all(jobs).then(function(){ CAL.pend={}; CAL.moved=null; CAL.msg='\u2713 Sent '+n+' change'+(n===1? '' : 's')+' to National for approval.'; calRender(); }).catch(function(e){ calErr(e); throw e; });
}
/* Leaving the Calendar with unsaved changes asks what to do with them. */
var calGuardSkip=false;
function calAskPend(cont){
  var n=calPendCount();
  calModal(calHead('<span class="vt" style="color:var(--dim)">Calendar</span>', n+' unsaved change'+(n===1? '' : 's'))+
    '<p class="c2-sub" style="margin:4px 0 14px">You changed '+(n===1? 'an item' : n+' items')+' on the calendar without saving. What should happen to '+(n===1? 'it' : 'them')+'?</p>'+
    '<div class="mbtns pend-choices"><button type="button" class="btn primary" data-pch="save">Save and close</button>'+(calCanShare()? '<button type="button" class="btn" data-pch="share">Share for approval</button>' : '')+
    '<button type="button" class="btn" data-pch="discard">Discard</button><button type="button" class="btn" data-pch="stay">Keep editing</button></div>');
  $("cal-modal-box").querySelectorAll("[data-pch]").forEach(function(b){ b.onclick=function(){
    var k=b.getAttribute("data-pch"); calCloseModal();
    if(k==="stay") return;
    var go=function(){ if(cont) cont(); };
    if(k==="save") calSavePend().then(go, function(){});
    else if(k==="share") calSharePend().then(go, function(){});
    else { CAL.pend={}; CAL.moved=null; CAL.msg=""; calRender(); go(); }
  }; });
}
document.addEventListener("click", function(e){
  if(calGuardSkip || !CAL.active || !calPendCount()) return;
  var t=e.target.closest && e.target.closest(".drawer-item, [data-cy]");
  if(!t || t.id==="dr-calendar") return;
  e.preventDefault(); e.stopPropagation();
  calAskPend(function(){ calGuardSkip=true; try{ t.click(); } finally{ calGuardSkip=false; } });
}, true);
window.addEventListener("beforeunload", function(e){ if(calPendCount()){ e.preventDefault(); e.returnValue=""; } });
function calDone(it, r){
  if(calNatRun(it)) return !!it.done;
  var d=calReg(it.year, r).done; return !!(d && d[it.id]);
}
function calTimeState(y, s, e){
  var t=calToday();
  if(y<t.y || (y===t.y && e<t.m)) return "late";
  if(y===t.y && s<=t.m && e>=t.m) return "now";
  return "up";
}
/* Status for one region: done | late | now | up | nat (National runs it). */
function calStatus(it, r){
  if(calNatRun(it)) return it.done? "done" : "nat";
  if(calDone(it, r)) return "done";
  var f=calEff(it, r); return calTimeState(it.year, f.s, f.e);
}
/* Status across every region it applies to. */
function calNatStatus(it){
  if(calNatRun(it)){ return it.done? "done" : calTimeState(it.year, it.s, it.e)==="late"? "late" : calTimeState(it.year, it.s, it.e); }
  var rs=calRegionsOf(it), open=rs.filter(function(r){ return !calDone(it, r); });
  if(!open.length) return "done";
  var st=open.map(function(r){ var f=calEff(it, r); return calTimeState(it.year, f.s, f.e); });
  return st.indexOf("late")>=0? "late" : st.indexOf("now")>=0? "now" : "up";
}
function calCentersFor(it, r){
  var rc=calReg(it.year, r).centers; if(rc && Array.isArray(rc[it.id])) return rc[it.id];
  if(it.centers && Array.isArray(it.centers[r])) return it.centers[r];
  return null;
}
function calAudTxt(it){
  if(CAL.slot){
    if(it.slot!=null) return calRegLabel(it.slot);
    if(calNatRun(it)) return "National";
    var c=calCentersFor(it, CAL.slot); return "From National"+(c && c.length? " · "+c.join(", ") : "");
  }
  if(it.slot!=null) return calRegLabel(it.slot);
  if(calNatRun(it)) return "National";
  if(!it.regions) return "All regions";
  return it.regions.map(function(r){ var c=it.centers && it.centers[r]; return CAL_RSHORT[r]+(c && c.length? " ("+c.length+" center"+(c.length===1? "" : "s")+")" : ""); }).join(", ");
}
function calAud(it){
  var x=calAudTxt(it), cls= x==="National"? " nat" : it.slot!=null? " reg" : (x==="All regions" || x.indexOf("From National")===0)? "" : " some";
  return '<span class="aud'+cls+'">'+esc(x)+'</span>'+(it.bulletin? ' <span class="aud some" title="Suggested for the security bulletin">Bulletin</span>' : '');
}
function calPill(it, r){
  var st= r? calStatus(it, r) : calNatStatus(it), f=r? calEff(it, r) : null, h="";
  if(f && f.shifted) h+='<span class="odp shp" title="'+esc(f.why)+'">↪ Moved to '+calSpan(f.s,f.e)+'</span>';
  if(!r && it.shifts){ var ks=Object.keys(it.shifts); if(ks.length) h+='<span class="odp shp" title="'+esc(ks.map(function(k){ var x=it.shifts[k]; return calRegLabel(k)+": "+calSpan(+x.s,+x.e)+(x.why? " ("+x.why+")" : ""); }).join("; "))+'">↪ '+ks.map(function(k){ return CAL_RSHORT[k]; }).join(", ")+' moved</span>'; }
  if(st==="done") return h+'<span class="odp ok">✓ Done</span>';
  if(st==="late"){
    if(!r && !calNatRun(it)){ var miss=calRegionsOf(it).filter(function(x){ return !calDone(it, x) && calTimeState(it.year, calEff(it,x).s, calEff(it,x).e)==="late"; }).map(function(x){ return CAL_RSHORT[x]; });
      return h+'<span class="odp late" title="Not done yet: '+esc(miss.join(", "))+'">Still open: '+(miss.length<=3? miss.join(", ") : miss.length+" regions")+'</span>'; }
    return h+'<span class="odp late">Still open</span>';
  }
  if(st==="now") return h+'<span class="odp now">This month</span>';
  return h;
}
function calTracker(it){
  if(calNatRun(it)) return '';
  var rs=calRegionsOf(it), n=rs.filter(function(r){ return calDone(it, r); }).length, late=calNatStatus(it)==="late";
  return '<div class="trk"><span class="dots">'+rs.map(function(r){ var d=calDone(it, r), lt=!d && calTimeState(it.year, calEff(it,r).s, calEff(it,r).e)==="late";
    return '<span class="rd'+(d? ' ok' : lt? ' late' : '')+'" title="'+esc(calRegLabel(r))+(d? ': done' : ': not yet')+'">'+CAL_RSHORT[r]+'</span>'; }).join("")+'</span><span class="cnt'+(n===rs.length? ' all' : late? ' late' : '')+'">'+n+' of '+rs.length+' done</span></div>';
}
function calLegend(){ return '<div class="vleg">'+calVerts().map(function(v){ return '<span><i style="background:'+esc(v.color)+'"></i>'+esc(v.label)+'</span>'; }).join("")+'</div>'; }
function calMonthOpts(sel){ return MONTHS.map(function(m,k){ return '<option value="'+k+'"'+(k===sel? ' selected' : '')+'>'+m+'</option>'; }).join(""); }
function calVertOpts(sel){ return calVerts().map(function(v){ return '<option value="'+esc(v.k)+'"'+(v.k===sel? ' selected' : '')+'>'+esc(v.label)+'</option>'; }).join(""); }
function calErr(e){ CAL.err=(e && e.message) || String(e); calRender(); }

/* ---------- loading ---------- */
function calUnsub(){ CAL.subs.forEach(function(u){ try{ u(); }catch(e){} }); CAL.subs=[]; CAL.subKey=""; }
function calSubscribe(){
  if(!currentUser || !calOn()) return;
  var t=calToday(), years=[CAL.year, t.y, t.y+1].filter(function(y,i,a){ return a.indexOf(y)===i; });
  var mine=allowedRegions()||[], broad=calBroad();
  var key=years.join(",")+"|"+(broad? "all" : mine.join("+"))+"|"+calLevel();
  if(key===CAL.subKey) return;
  calUnsub(); CAL.subKey=key; CAL.items={}; CAL.regs={}; CAL.reqs={};
  var buckets={};
  function itemsSnap(tag){ return function(snap){ var b=buckets[tag]={}; snap.forEach(function(d){ var x=d.data(); x.id=d.id; b[d.id]=x; });
    CAL.items={}; Object.keys(buckets).forEach(function(k){ var bb=buckets[k]; Object.keys(bb).forEach(function(id){ CAL.items[id]=bb[id]; }); }); calRender(); }; }
  years.forEach(function(y){
    if(broad){
      CAL.subs.push(db.collection("calitems").where("year","==",y).onSnapshot(itemsSnap("a"+y), calErr));
      CAL.subs.push(db.collection("calregion").where("year","==",y).onSnapshot(function(snap){ snap.docChanges().forEach(function(c){ if(c.type==="removed") delete CAL.regs[c.doc.id]; else CAL.regs[c.doc.id]=c.doc.data(); }); calRender(); }, calErr));
    } else {
      CAL.subs.push(db.collection("calitems").where("year","==",y).where("slot","==",null).onSnapshot(itemsSnap("n"+y), calErr));
      mine.forEach(function(lr){
        CAL.subs.push(db.collection("calitems").where("year","==",y).where("slot","==",lr).onSnapshot(itemsSnap("r"+y+"_"+lr), calErr));
        CAL.subs.push(db.collection("calregion").doc(y+"_"+lr).onSnapshot(function(s){ if(s.exists) CAL.regs[s.id]=s.data(); else delete CAL.regs[s.id]; calRender(); }, calErr));
      });
    }
  });
  var rqs= broad? [db.collection("calrequests")] : mine.map(function(lr){ return db.collection("calrequests").where("slot","==",lr); }), rqb={};
  rqs.forEach(function(rq, i){
    CAL.subs.push(rq.onSnapshot(function(snap){ var b=rqb[i]={}; snap.forEach(function(d){ var x=d.data(); x.id=d.id; b[d.id]=x; });
      CAL.reqs={}; Object.keys(rqb).forEach(function(k){ Object.keys(rqb[k]).forEach(function(id){ CAL.reqs[id]=rqb[k][id]; }); }); calRender(); renderCalBadge(); }, calErr));
  });
  CAL.subs.push(db.collection("calsettings").doc("main").onSnapshot(function(s){ CAL.settings=s.exists? s.data() : {}; calRender(); }, calErr));
}
function calLoadCenters(slot){
  if(CAL.centers[slot]) return Promise.resolve(CAL.centers[slot]);
  return db.collection("jkcenters").where("slot","==",slot).get().then(function(q){
    var l=[]; q.forEach(function(d){ var n=(d.data()||{}).name; if(n && l.indexOf(n)<0) l.push(n); });
    l.sort(); CAL.centers[slot]=l; return l;
  }).catch(function(){ CAL.centers[slot]=[]; return []; });
}

/* ---------- writes ---------- */
function calSaveItem(id, data){
  data.updatedAt=serverNow(); data.updatedBy=(currentUser && currentUser.email)||"";
  if(id) return db.collection("calitems").doc(id).set(data, {merge:true});
  data.createdAt=serverNow();
  return db.collection("calitems").add(data);
}
function calSetRegion(y, slot, patch){
  var p={year:y, slot:slot, updatedAt:serverNow()}; Object.keys(patch).forEach(function(k){ p[k]=patch[k]; });
  return db.collection("calregion").doc(y+"_"+slot).set(p, {merge:true});
}
function calMarkDone(it, r, on){
  if(calNatRun(it)) return calSaveItem(it.id, {done: on? calStamp() : null});
  var d={}; d[it.id]= on? calStamp() : firebase.firestore.FieldValue.delete();
  return calSetRegion(it.year, r, {done:d});
}
function calSaveSettings(patch){ return db.collection("calsettings").doc("main").set(patch, {merge:true}); }

/* ---------- page shell ---------- */
function calTabsFor(){
  var open=calOpenReqs().length;
  if(CAL.slot){
    var mine=Object.keys(CAL.reqs).map(function(k){ return CAL.reqs[k]; }).filter(function(q){ return q.slot===CAL.slot && q.status==="open"; }).length;
    var t=[["dash","Dashboard"],["plan","Plan"],["cal","Calendar"],["track","Tracking"],["req","My requests",mine]];
    if(calIsLead() && lockedRegion()===CAL.slot) t.push(["people","People"]);
    return t;
  }
  return [["dash","Dashboard"],["plan","Plan"],["cal","Calendar"],["track","Tracking"],["req","Requests", calNat()? open : 0]];
}
function calOpenReqs(){ return Object.keys(CAL.reqs).map(function(k){ return CAL.reqs[k]; }).filter(function(q){ return q.status==="open"; }); }
function calRender(){
  var root=$("cal-root"); if(!root || !CAL.active) return;
  if(!calOn()){ root.innerHTML='<section class="card"><h3>Calendar</h3><p class="c2-sub">You do not have calendar access yet. Ask your region lead or an admin.</p></section>'; return; }
  var who= CAL.slot? calRegLabel(CAL.slot) : "National";
  var tabs=calTabsFor(); if(!tabs.some(function(t){ return t[0]===CAL.tab; })) CAL.tab="dash";
  calSetHeader();
  var h='';
  if(CAL.err) h+='<div class="ro-note" style="background:#fdecea;color:#8a1c12">Something went wrong: '+esc(CAL.err)+' <button type="button" class="lnk" id="cal-errx">Dismiss</button></div>';
  var pickAl= calNat()? null : allowedRegions(), pickList= REGIONS.filter(function(r){ return !pickAl || pickAl.indexOf(r.slot)>=0; });
  var regPick= (calNat() || (pickAl && pickAl.length>1))? '<label class="bh-pick">View <select id="cal-regpick" aria-label="Which calendar to view">'+(calNat()? '<option value="national"'+(CAL.slot? '' : ' selected')+'>National</option>' : '')+
    pickList.map(function(r){ return '<option value="'+r.slot+'"'+(CAL.slot===r.slot? ' selected' : '')+'>'+esc(r.label)+'</option>'; }).join("")+'</select></label>' : '';
  /* like the bulletin: the region View dropdown sits in the top header row, the page heading names the region */
  var ps=$("cal-pickslot"); if(ps && ps.getAttribute("data-k")!==regPick){ ps.setAttribute("data-k",regPick); ps.innerHTML=regPick; }
  h+='<div class="c2-hd cal-top"><div><h3 class="cal-h">'+esc(who)+' <span class="cal-yr"><button type="button" class="btn small" data-cy="-1" aria-label="Previous year">‹</button><b>'+CAL.year+'</b><button type="button" class="btn small" data-cy="1" aria-label="Next year">›</button></span></h3>'+
    '<p class="c2-sub">'+(CAL.slot? "Your region's plan: National's items for "+esc(who)+", plus your own." : "The national plan, and how every region is doing.")+(calLevel()==="view" || (CAL.slot && !calCanEditSlot(CAL.slot)) || (!CAL.slot && !calNat())? ' <span class="aud">View only</span>' : '')+'</p></div>'+
    '<div class="cal-topr"><div class="cal-views" role="tablist">'+tabs.map(function(t){ return '<button type="button" data-ctab="'+t[0]+'" aria-selected="'+(CAL.tab===t[0])+'">'+t[1]+(t[2]? ' <span class="tbadge">'+t[2]+'</span>' : '')+'</button>'; }).join("")+'</div></div></div>';
  if(CAL.settings===null){ root.innerHTML=h+'<p class="c2-sub">Loading the calendar…</p>'; calWire(); return; }
  h+=calPendBar();
  var body;
  try{
    if(CAL.slot) body= CAL.tab==="dash"? calRDash() : CAL.tab==="plan"? calPlanHtml() : CAL.tab==="cal"? calCalHtml() : CAL.tab==="track"? calRTrack() : CAL.tab==="people"? calPeopleHtml() : calReqHtml();
    else body= CAL.tab==="dash"? calNDash() : CAL.tab==="plan"? calPlanHtml() : CAL.tab==="cal"? calCalHtml() : CAL.tab==="track"? calNTrack() : calReqHtml();
  }catch(e){ body='<p class="c2-sub">Could not draw this page: '+esc(e.message)+'</p>'; if(window.console) console.error(e); }
  root.innerHTML=h+body;
  calWire();
}
function renderCalBadge(){
  var b=$("dr-calendar-badge"); if(!b) return;
  var n= calNat()? calOpenReqs().length : 0;
  b.textContent=n; b.hidden=!n;
}

/* ---------- National dashboard ---------- */
function calNextQ(){ var t=calToday(), out=[]; for(var i=1;i<=3;i++){ var m=t.m+i, y=t.y; if(m>11){ m-=12; y++; } out.push({y:y,m:m}); } return out; }
function calRow(it, sub, right){ var v=calV(it.v); return '<div class="db-i" data-cid="'+esc(it.id)+'" style="cursor:pointer"><i style="background:'+esc(v.color)+'"></i><div><b>'+esc(it.title)+'</b><small>'+sub+'</small></div><span class="db-rt">'+right+'</span></div>'; }
function calNDash(){
  var t=calToday(), all=calItemsOf(t.y).filter(function(it){ return it.slot==null && (calNat() || calShared(it.year)); });
  var late=all.filter(function(it){ return it.step!=="theme" && calNatStatus(it)==="late"; });
  var now=all.filter(function(it){ return it.s<=t.m && it.e>=t.m; });
  var nq=calNextQ(), nqItems=[];
  nq.forEach(function(q){ calItemsOf(q.y).forEach(function(it){ if(it.slot==null && it.s===q.m) nqItems.push(it); }); });
  var h='';
  var open=calOpenReqs();
  if(calNat() && open.length) h+='<section class="card db-act"><h3>Waiting for you <span class="tbadge">'+open.length+'</span></h3>'+open.map(calReqLine).join("")+'</section>';
  h+='<div class="db-top">'+
    '<section class="db-c alert"><h4>Could use support</h4><div class="db-big">'+late.length+'</div><p>items still open in at least one region</p><button class="btn small" data-ctab="track">See where to help ›</button></section>'+
    '<section class="db-c"><h4>This month</h4><div class="db-big">'+now.length+'</div><p>items in '+MONTHS[t.m]+'</p></section>'+
    '<section class="db-c"><h4>Next quarter</h4><div class="db-big">'+nqItems.length+'</div><p>starting '+MSHORT[nq[0].m]+' – '+MSHORT[nq[2].m]+' '+nq[2].y+'</p></section></div>';
  h+='<div class="db-cols"><section class="card db-l"><h3>This month · '+MONTHS[t.m]+'</h3>'+(now.length? now.map(function(it){ return calRow(it, (it.step==="theme"? "Theme" : CAL_TYPES[calType(it)]||"")+" · "+calSpan(it.s,it.e), calNatRun(it)? calPill(it) : calTracker(it)); }).join("") : '<p class="ml-none">Nothing planned for this month.</p>')+'</section>'+
    '<section class="card db-l"><h3>Next quarter · '+MSHORT[nq[0].m]+' – '+MSHORT[nq[2].m]+' '+nq[2].y+'</h3>';
  var any=false;
  nq.forEach(function(q){ var l=nqItems.filter(function(it){ return it.year===q.y && it.s===q.m; }); if(!l.length) return; any=true;
    h+='<div class="db-m">'+MONTHS[q.m]+'</div>'+l.map(function(it){ return calRow(it, (it.step==="theme"? "Theme" : CAL_TYPES[calType(it)]||"")+(it.e!==it.s? " · "+calSpan(it.s,it.e) : ""), calAud(it)); }).join(""); });
  if(!any) h+='<p class="ml-none">Nothing planned yet. '+(calNat()? 'Open <button type="button" class="lnk" data-ctab="plan">Plan</button> to add it.' : '')+'</p>';
  h+='</section></div>';
  h+='<section class="card"><h3>Regions at a glance</h3><div class="db-regs">'+REGIONS.map(function(r){
    var lt=all.filter(function(it){ return it.step!=="theme" && calApplies(it, r.slot) && calStatus(it, r.slot)==="late"; }).length;
    var nw=all.filter(function(it){ return it.step!=="theme" && calApplies(it, r.slot) && calStatus(it, r.slot)==="now"; }).length;
    return '<div class="db-r'+(lt? ' bad' : nw? ' warn' : ' ok')+'"><b>'+esc(r.label)+'</b><span>'+(lt? lt+' still open' : nw? nw+' this month' : '✓ On track')+'</span></div>'; }).join("")+'</div></section>';
  return h;
}
function calReqLine(q){
  var kind={move:"Different month",skip:"Skip this year",centers:"Centers",other:"Other",add:"New item",edit:"Edit",delete:"Remove"}[q.kind]||"Change";
  return '<div class="db-a"><div><b>'+esc(calRegLabel(q.slot))+'</b> · '+esc(kind)+' · '+esc(q.itemTitle||"")+'<small>'+(q.kind==="move"? 'Move to <b>'+calSpan(+q.s,+q.e)+'</b> · ' : '')+'“'+esc(q.why||"")+'”</small></div><div class="cr-b"><button class="btn primary small" data-rq="'+esc(q.id)+'" data-do="ok">Approve</button><button class="btn small" data-rq="'+esc(q.id)+'" data-do="talk">Reply</button></div></div>';
}

/* ---------- Region dashboard ---------- */
function calRItems(y){ var r=CAL.slot; return calItemsOf(y).filter(function(it){ return calVisibleTo(it, r); }); }
function calRDash(){
  var r=CAL.slot, t=calToday(), items=calRItems(t.y).filter(function(it){ return it.step!=="theme"; });
  var late=items.filter(function(it){ return calStatus(it, r)==="late"; });
  var now=items.filter(function(it){ return calStatus(it, r)==="now"; });
  var nq=calNextQ(), nqItems=[]; nq.forEach(function(q){ calRItems(q.y).forEach(function(it){ if(calEff(it, r).s===q.m) nqItems.push(it); }); });
  var y=CAL.year, can=calCanEditSlot(r), h='';
  var conf=calReg(y, r).confirmed;
  if(calShared(y) && !conf) h+='<div class="al-go" style="margin:0 0 14px"><b>The '+y+' national plan is ready.</b> Review it and confirm for '+esc(calRegLabel(r))+', or suggest a change.'+(can? '<button class="btn primary" data-goreview>Review and confirm</button>' : '')+'</div>';
  else if(!calShared(y)) h+='<div class="ro-note">National is still planning '+y+'. You can already add your own themes and events.</div>';
  h+='<div class="db-top"><section class="db-c alert"><h4>Still open</h4><div class="db-big">'+late.length+'</div><p>from earlier months</p></section>'+
    '<section class="db-c"><h4>This month</h4><div class="db-big">'+now.length+'</div><p>due in '+MONTHS[t.m]+'</p></section>'+
    '<section class="db-c"><h4>Next quarter</h4><div class="db-big">'+nqItems.length+'</div><p>coming up '+MSHORT[nq[0].m]+' – '+MSHORT[nq[2].m]+'</p></section></div>';
  var todo=late.concat(now);
  var more=todo.length-8; todo=todo.slice(0,8);
  h+='<div class="db-cols"><section class="card db-l"><h3>To do now</h3>'+(todo.length? todo.map(function(it){ var f=calEff(it, r);
      return calRow(it, calSpan(f.s,f.e)+' '+calAud(it), calPill(it, r)+(can && !calNatRun(it)? '<button class="btn primary small" data-cdone="'+esc(it.id)+'">Mark done</button>' : '')); }).join("") : '<p class="ml-none">✓ Nothing open. Nice work.</p>')+(more>0? '<p style="margin:10px 0 0"><button type="button" class="btn small" data-ctab="track">See '+more+' more in Tracking ›</button></p>' : '')+'</section>'+
    '<section class="card db-l"><h3>Next quarter · '+MSHORT[nq[0].m]+' – '+MSHORT[nq[2].m]+' '+nq[2].y+'</h3>'+(nqItems.length? nqItems.map(function(it){ var f=calEff(it, r); return calRow(it, calSpan(f.s,f.e)+' '+calAud(it), calPill(it, r)); }).join("") : '<p class="ml-none">Nothing planned yet.</p>')+'</section></div>';
  return h;
}

/* ---------- Plan: the five steps ---------- */
function calMonthRows(items, chip, addKind){
  var t=calToday(), h='<div class="ml">';
  for(var m=0;m<12;m++){
    var its=items.filter(function(x){ var f=CAL.slot? calEff(x, CAL.slot) : x; return x.step==="theme"? (f.s<=m && f.e>=m) : f.s===m; });
    h+='<div class="ml-r'+(CAL.year===t.y && m===t.m? ' now' : '')+'"><div class="ml-m">'+MONTHS[m]+'</div><div class="ml-c">'+(its.length? its.map(chip).join("") : '<span class="ml-none">Nothing yet</span>')+'</div>'+
      (addKind? '<button class="btn small ml-add" data-cadd="'+addKind+'" data-m="'+m+'">+ Add</button>' : '<span></span>')+'</div>';
  }
  return h+'</div>';
}
function calChip(it){
  var v=calV(it.v), f=CAL.slot? calEff(it, CAL.slot) : {s:it.s,e:it.e};
  if(it.step==="theme") return '<button type="button" class="ch thv" style="--vc:'+esc(v.color)+'" data-cid="'+esc(it.id)+'" title="'+esc(v.label)+'"><i></i>'+esc(it.title)+(it.e!==it.s? ' <small>'+MSHORT[it.s]+' \u2013 '+MSHORT[it.e]+'</small>' : '')+(it.slot!=null? ' <span class="aud reg">'+esc(calRegLabel(it.slot))+'</span>' : '')+'</button>';
  return '<button type="button" class="ch ev'+(it.slot!=null? ' own' : '')+'" style="--vc:'+esc(v.color)+'" data-cid="'+esc(it.id)+'"><i></i>'+esc(it.title)+(f.e!==f.s? ' <small>to '+MSHORT[f.e]+'</small>' : '')+' '+calAud(it)+(f.shifted? ' <span class="odp shp" style="margin:0">↪ '+MSHORT[f.s]+'</span>' : '')+'</button>';
}
function calPlanHtml(){
  var y=CAL.year, R=CAL.slot, steps=R? CAL_RSTEPS : CAL_STEPS;
  var all= R? calRItems(y) : calItemsOf(y).filter(function(it){ return it.slot==null; });
  var h='';
  if(!R && !all.length && calNat()) h+=calStartHtml(y);
  var i=steps.map(function(s){ return s[0]; }).indexOf(CAL.step); if(i<0){ i=0; CAL.step=steps[0][0]; }
  h+='<ol class="stp">'+steps.map(function(s,j){ return '<li><button type="button" data-cstep="'+s[0]+'" class="'+(j===i? 'on' : j<i? 'done' : '')+'"><span class="num">'+(j<i? '✓' : j+1)+'</span>'+s[1]+'</button></li>'; }).join("")+'</ol>';
  h+='<section class="card stp-card"><h3>Step '+(i+1)+'. '+steps[i][1]+'</h3><p class="c2-sub" style="margin:-4px 0 12px">'+steps[i][2]+'</p>'+(R? calRStep(CAL.step, all) : calNStep(CAL.step, all))+
    '<div class="stp-nav">'+(i>0? '<button class="btn" data-cstep="'+steps[i-1][0]+'">‹ Back</button>' : '<span></span>')+(i<steps.length-1? '<button class="btn primary" data-cstep="'+steps[i+1][0]+'">Next: '+steps[i+1][1]+' ›</button>' : '<button class="btn primary" data-ctab="cal">See the calendar</button>')+'</div></section>';
  return h;
}
function calByStep(all, k){ return all.filter(function(it){ return it.step===k && (!CAL.vert || it.v===CAL.vert) && (k==="theme" || calTypeOk(it)); }); }
function calNStep(k, all){
  var can=calNat();
  if(k==="review") return calNReview(all);
  if(k==="required") return calLegend()+calReqList(calByStep(all, "required"))+(can? '<div class="rq-add"><button class="btn" data-cadd="required" data-m="0">+ Add required initiative</button></div>' : '');
  return calLegend()+calMonthRows(calByStep(all, k), calChip, can? k : "");
}
function calReqList(list){
  if(!list.length) return '<p class="ml-none" style="padding:8px 0">Nothing yet.</p>';
  return '<div class="ml">'+list.map(function(it){ var v=calV(it.v), R=CAL.slot;
    var right= R? calPill(it, R) : (function(){ var rs=calRegionsOf(it), n=rs.filter(function(r){ return calDone(it, r); }).length; return '<span class="n'+(n===rs.length? ' all' : '')+'">'+n+' of '+rs.length+' regions done</span>'; })();
    return '<div class="rq-r" data-cid="'+esc(it.id)+'"><span class="dot" style="background:'+esc(v.color)+'"></span><b>'+esc(it.title)+'</b><span class="w">'+esc(calSpan(it.s,it.e)+(it.freq? " · "+it.freq : ""))+'</span>'+right+'</div>'; }).join("")+'</div>';
}
function calNReview(all){
  var y=CAL.year, cnt=function(k){ return all.filter(function(it){ return it.step===k; }).length; };
  var h='<div class="rv">'+[["theme","Themes"],["national","National events"],["regional","Regional events"],["required","Required initiatives"]].map(function(x){ return '<button type="button" data-cstep="'+x[0]+'"><b>'+cnt(x[0])+'</b>'+x[1]+'<small>'+(calNat()? 'Edit' : 'See')+' ›</small></button>'; }).join("")+'</div>';
  var shared=calShared(y), opens=calOpenReqs().filter(function(q){ return q.year===y; });
  var n=REGIONS.filter(function(r){ return calReg(y, r.slot).confirmed; }).length;
  if(!shared) h+='<div class="al-go"><b>Not shared yet.</b> When the plan looks right, share it. Each region then sees it, can suggest changes, and confirms.'+(calNat()? '<button class="btn primary" data-cshare="1"'+(all.length? '' : ' disabled')+'>Share with the regions</button>' : '')+'</div>';
  h+='<h4 class="rv-h">Region confirmations</h4><div class="ml">'+REGIONS.map(function(r){
    var c=calReg(y, r.slot).confirmed, q=opens.filter(function(x){ return x.slot===r.slot; }).length;
    return '<div class="al-r"><span class="st '+(c? 'ok' : q? 'ch' : '')+'">'+(c? '✓' : q? '!' : '•')+'</span><b>'+esc(r.label)+'</b><span class="w">'+(c? 'Confirmed '+calWhen(c.at)+(c.name? ' by '+esc(c.name) : '') : q? q+' suggested change'+(q===1? '' : 's')+' waiting' : shared? 'Not reviewed yet' : 'Waiting for the plan')+'</span>'+(q && calNat()? '<button class="btn small" data-ctab="req">See request</button>' : '<span></span>')+'</div>'; }).join("")+'</div>';
  if(shared) h+='<div class="al-go ok"><b>'+n+' of 7 regions confirmed.</b> Shared '+calWhen(calPlan(y).sharedAt)+'. Regions add their own dates, centers and local events, like camps, on their calendars.'+(calNat()? '<button class="btn" data-cshare="0">Stop sharing</button>' : '')+'</div>';
  if(isAdmin() && all.length) h+='<p style="margin:14px 0 0;text-align:right"><button type="button" class="btn small danger" data-cclear>Clear the whole '+y+' calendar</button></p>';
  return h;
}
function calRStep(k, all){
  var R=CAL.slot, y=CAL.year, can=calCanEditSlot(R);
  if(k==="review"){
    var cnt=function(st){ return all.filter(function(it){ return it.step===st; }).length; };
    var own=all.filter(function(it){ return it.slot===R; }).length;
    var mine=Object.keys(CAL.reqs).map(function(x){ return CAL.reqs[x]; }).filter(function(q){ return q.slot===R && q.year===y; });
    var c=calReg(y, R).confirmed;
    var h='<div class="rv">'+[["theme","Themes"],["national","National events"],["regional","Regional events"],["required","Required initiatives"]].map(function(x){ return '<button type="button" data-cstep="'+x[0]+'"><b>'+cnt(x[0])+'</b>'+x[1]+'<small>Check ›</small></button>'; }).join("")+'</div>';
    h+='<p class="c2-sub" style="margin:4px 0 12px">Includes '+own+' item'+(own===1? '' : 's')+' added by '+esc(calRegLabel(R))+'.</p>';
    if(mine.length) h+='<h4 class="rv-h">Your suggested changes</h4><div class="ml">'+mine.map(function(q){ return '<div class="al-r"><span class="st '+(q.status==="approved"? 'ok' : q.status==="open"? 'ch' : '')+'">'+(q.status==="approved"? '✓' : q.status==="open"? '!' : '•')+'</span><b>'+esc(q.itemTitle||"")+'</b><span class="w">'+esc(calReqKind(q))+' · '+(q.status==="open"? 'Waiting for National' : q.status==="approved"? 'Approved by National' : 'Kept as planned')+'</span><span></span></div>'; }).join("")+'</div>';
    if(!calShared(y)) h+='<div class="al-go"><b>National is still planning '+y+'.</b> You can confirm once they share it.</div>';
    else if(c) h+='<div class="al-go ok"><b>✓ Confirmed '+calWhen(c.at)+(c.name? ' by '+esc(c.name) : '')+'.</b> You can still suggest changes from any National item.'+(can? '<button class="btn" data-cconfirm="0">Undo</button>' : '')+'</div>';
    else h+='<div class="al-go"><b>Ready?</b> Confirming tells National that '+esc(calRegLabel(R))+' is on board with this plan. You can still suggest changes later.'+(can? '<button class="btn primary" data-cconfirm="1">Confirm for '+esc(calRegLabel(R))+'</button>' : '')+'</div>';
    return h;
  }
  if(k==="national") return '<div class="ro-note">🔒 National events are set by the national team. Open one to choose your centers or suggest a change.</div>'+calLegend()+calMonthRows(calByStep(all, "national"), calChip, "");
  if(k==="required") return calLegend()+calReqList(calByStep(all, "required"));
  return calLegend()+calMonthRows(calByStep(all, k), calChip, can? k : "");
}
function calReqKind(q){ return {move:"Different month",skip:"Skip this year",centers:"Centers",other:"Other change",add:"New item",edit:"Edit",delete:"Remove"}[q.kind]||"Change"; }

/* An empty year: start from the planning sheet or from last year. */
function calStartHtml(y){
  var prev=calItemsOf(y-1).filter(function(it){ return it.slot==null; }).length;
  return '<section class="card" style="border:1.5px dashed var(--brand-line,#c9d9ec)"><h3>Start the '+y+' plan</h3><p class="c2-sub">Nothing is planned for '+y+' yet. Pick a starting point, then change what you need in the steps below.</p>'+
    '<div class="mbtns" style="border-top:0;padding-top:0">'+(prev? '<button class="btn primary" data-cstart="copy">Copy the '+(y-1)+' national plan ('+prev+' items)</button>' : '')+
    '<button class="btn'+(prev? '' : ' primary')+'" data-cstart="sheet">Load the 2026 planning sheet</button><span class="c2-sub" style="align-self:center">Or add items one by one below.</span></div></section>';
}

/* ---------- Calendar: Month / Quarter / Year ---------- */
function calRange(){ return CAL.view==="month"? [CAL.m,CAL.m] : CAL.view==="quarter"? [Math.floor(CAL.m/3)*3, Math.floor(CAL.m/3)*3+2] : [0,11]; }
function calCalItems(){ var y=CAL.year; return (CAL.slot? calRItems(y) : calItemsOf(y).filter(function(it){ return it.slot==null; })).filter(function(it){ return it.step==="theme" || calTypeOk(it); }); }
function calCanDrag(it){ return CAL.slot? (it.slot===CAL.slot && calCanEditSlot(CAL.slot)) : (it.slot==null && calNat()); }
function calCalHtml(){
  var R=calRange(), t=calToday();
  var title=CAL.view==="month"? MONTHS[CAL.m]+" "+CAL.year : CAL.view==="quarter"? "Q"+(R[0]/3+1)+" "+CAL.year+' <small>'+MSHORT[R[0]]+' – '+MSHORT[R[1]]+'</small>' : String(CAL.year);
  /* In Year view the year is already stepped next to the region name, so
     the bar skips its own year control and keeps just the filters. */
  var h='<div class="c2-bar">'+(CAL.view==="year"? '' : '<div class="c2-nav"><button class="btn" data-cnav="-1" aria-label="Previous">‹</button><button class="btn" data-cnav="1" aria-label="Next">›</button><h2>'+title+'</h2></div>')+
    '<label class="c2-sel"><span>Work stream</span><select id="cal-fvert"><option value="">All work streams</option>'+calVertOpts(CAL.vert)+'</select></label>'+
    '<label class="c2-sel"><span>Type</span><select id="cal-ftype"><option value="">All types</option>'+Object.keys(CAL_TYPES).map(function(k){ return '<option value="'+k+'"'+(CAL.ftype===k? ' selected' : '')+'>'+CAL_TYPES[k]+'</option>'; }).join("")+'</select></label>'+
    '<span class="cal-out" style="margin-left:auto"><button type="button" class="btn small" id="cal-print" title="Print this calendar" aria-label="Print">Print</button><button type="button" class="btn small" id="cal-pdf" title="Download this calendar as a PDF" aria-label="Download PDF">&#8681; PDF</button></span>'+
    '<div class="cal-views" role="tablist">'+[["month","Month"],["quarter","Quarter"],["year","Year"]].map(function(v){ return '<button type="button" data-cview="'+v[0]+'" aria-selected="'+(CAL.view===v[0])+'">'+v[1]+'</button>'; }).join("")+'</div>'+
    '</div>';
  if(CAL.msg && !calPendCount()) h+='<div class="c2-moved">'+CAL.msg+'</div>';
  return h+'<div id="cal-capture">'+(CAL.view==="month"? calMonthList() : calBars())+'</div>';
}
function calMonthList(){
  var a=CAL.m, r=CAL.slot, items=calCalItems().filter(function(it){ var f=calEff(it, r); return it.step!=="theme" && f.e>=a && f.s<=a; });
  var vcol={}; calVerts().forEach(function(v){ vcol[v.k]=v.color; });
  var thm=calCalItems().filter(function(it){ var f=calEff(it, r); return it.step==="theme" && (!CAL.vert || it.v===CAL.vert) && f.e>=a && f.s<=a; });
  var h= thm.length? '<div class="nml-thm"><span class="nml-thl">★ Themes</span>'+thm.map(function(it){ var f=calEff(it, r);
    return '<button type="button" class="pb-pill" data-cid="'+esc(it.id)+'" style="--vc:'+esc(vcol[it.v]||"#8a6d1f")+'">'+esc(it.title)+(f.e!==f.s? ' <small>'+calSpan(f.s,f.e)+'</small>' : '')+'</button>'; }).join("")+'</div>' : '';
  h+='<div class="nml">';
  calVerts().filter(function(v){ return !CAL.vert || CAL.vert===v.k; }).forEach(function(v){
    var l=items.filter(function(it){ return it.v===v.k; });
    h+='<section class="nml-v" style="--vc:'+esc(v.color)+'"><h4><i></i>'+esc(v.label)+' <small>'+l.length+'</small></h4>';
    if(!l.length) h+='<p class="pb-empty">Nothing planned this month</p>';
    l.forEach(function(it){ var f=calEff(it, r);
      h+='<button type="button" class="nml-i '+calType(it)+'" data-cid="'+esc(it.id)+'"><span class="t">'+(it.step==="required"? '<span class="ic">◆</span>' : '')+esc(it.title)+'</span><span class="m">'+calAud(it)+' '+esc(CAL_TYPES[calType(it)]||"")+' · '+calSpan(f.s,f.e)+'</span>'+calPill(it, r)+(r || calNatRun(it)? '' : calTracker(it))+'</button>'; });
    h+='</section>';
  });
  return h+'</div>';
}
/* Stack theme pills like bricks: each one drops only as far as the
   pills already sitting in its own months, not a whole lane. */
function calStackThemes(){
  document.querySelectorAll(".calx .pb-tgrid").forEach(function(g){
    var sky=[], gap=4, top=0;
    g.querySelectorAll(".pb-pill").forEach(function(p){
      var s=+p.dataset.ts, e=+p.dataset.te, y=0, i;
      for(i=s;i<=e;i++) y=Math.max(y, sky[i]||0);
      p.style.marginTop=y+"px";
      var b=y+p.offsetHeight+gap;
      for(i=s;i<=e;i++) sky[i]=b;
      top=Math.max(top,b);
    });
    g.style.height=Math.max(0,top-gap)+"px";
  });
}
if(!window.__calStackRs){ window.__calStackRs=1; window.addEventListener("resize", function(){ calStackThemes(); }); }
function calBars(){
  var R=calRange(), a=R[0], b=R[1], n=b-a+1, r=CAL.slot, t=calToday();
  var h='<div class="pb n'+n+'" style="--n:'+n+'"><div class="pb-row pb-head"><div class="pb-l">'+(n===12? CAL.year : 'Q'+(a/3+1)+' '+CAL.year)+'</div>';
  for(var i=a;i<=b;i++) h+='<div class="pb-m'+(CAL.year===t.y && i===t.m? ' now' : '')+'"><button type="button" data-cmonth="'+i+'">'+(n<12? MONTHS[i] : MSHORT[i])+'</button></div>';
  /* Themes (holidays, awareness months, main events) ride on top as
     pills that stretch across the months they cover. */
  var vcol={}; calVerts().forEach(function(v){ vcol[v.k]=v.color; });
  var thm=calCalItems().filter(function(it){ var f=calEff(it, r); return it.step==="theme" && (!CAL.vert || it.v===CAL.vert) && f.e>=a && f.s<=b; })
    .sort(function(x,y){ var fx=calEff(x, r), fy=calEff(y, r); return fx.s-fy.s || (fy.e-fy.s)-(fx.e-fx.s); });
  if(thm.length){ h+='<div class="pb-hthm"><div class="pb-tgrid">'+thm.map(function(it){ var f=calEff(it, r), s=Math.max(f.s,a), e=Math.min(f.e,b), cl=f.s<a, cr=f.e>b;
      return '<button type="button" class="pb-pill" data-cid="'+esc(it.id)+'" data-ts="'+(s-a)+'" data-te="'+(e-a)+'" style="--vc:'+esc(vcol[it.v]||"#8a6d1f")+';grid-column:'+(s-a+1)+' / '+(e-a+2)+'" title="Theme: '+esc(it.title)+(f.e!==f.s? ' ('+calSpan(f.s,f.e)+')' : '')+'">'+(cl? '‹ ' : '')+esc(it.title)+(cr? ' ›' : '')+'</button>'; }).join("")+'</div></div>';
    setTimeout(calStackThemes, 0); }
  h+='</div>'; /* end of the month header, which carries the theme pills */
  calVerts().filter(function(v){ return !CAL.vert || CAL.vert===v.k; }).forEach(function(v){
    var items=calCalItems().filter(function(it){ var f=calEff(it, r); return it.v===v.k && it.step!=="theme" && f.e>=a && f.s<=b; });
    var lanes=[];
    items.forEach(function(it){ var f=calEff(it, r); for(var i=0;i<lanes.length;i++){ if(lanes[i].every(function(q){ var g=calEff(q, r); return g.e<f.s || g.s>f.e; })){ lanes[i].push(it); return; } } lanes.push([it]); });
    h+='<div class="pb-row pb-v" style="--vc:'+esc(v.color)+'"><div class="pb-l"><i></i>'+esc(v.label)+'</div><div class="pb-lanes">'+(lanes.length? lanes.map(function(l){
      return '<div class="pb-lane">'+l.map(function(it){ var f=calEff(it, r), s=Math.max(f.s,a), e=Math.min(f.e,b), cl=f.s<a, cr=f.e>b, dr=calCanDrag(it) && !f.shifted;
        return '<button type="button" class="pb-bar '+calType(it)+(it.step==="required"? ' req' : '')+(dr? ' drag' : '')+(cl? ' cl' : '')+(cr? ' cr' : '')+(f.pending? ' moved' : '')+'" data-cid="'+esc(it.id)+'" style="grid-column:'+(s-a+1)+' / '+(e-a+2)+'" title="'+esc((CAL_TYPES[calType(it)]||"")+": "+it.title)+'">'+(cl? '<span class="ar">‹ </span>' : '')+(it.step==="required"? '<span class="ic">◆</span>' : '')+esc(it.title)+(cr? '<span class="ar"> ›</span>' : '')+
          (n<12? '<small class="sp">'+(f.e!==f.s? calSpan(f.s,f.e)+' · ' : '')+esc(calAudTxt(it))+'</small>' : '')+calPill(it, r)+(dr && !cr? '<span class="rs" data-rs></span>' : '')+'</button>'; }).join("")+'</div>';
    }).join("") : '<div class="pb-empty">Nothing planned</div>')+'</div></div>';
  });
  var canAny= CAL.slot? calCanEditSlot(CAL.slot) : calNat();
  h+='</div><div class="pb-key"><span><i class="k initiative"></i>Initiative (can span months)</span><span><i class="k training"></i>Training</span><span><i class="k event"></i>Event</span><span><i class="k meeting"></i>Meeting</span><span>◆ Required for every region</span><span>'+
    (!canAny? 'Click an item for details' : CAL.slot? 'Click an item for details · drag your own '+esc(calRegLabel(CAL.slot))+' items to move them · National items are fixed (suggest a change instead)' : 'Click an item for details · drag to move it · drag its right edge to change how long it runs')+'</span></div>';
  return h;
}
function calWireDrag(root){
  var R=calRange(), a=R[0], b=R[1], n=b-a+1;
  root.querySelectorAll(".pb-bar.drag").forEach(function(bar){
    bar.onpointerdown=function(ev){
      if(ev.button && ev.button!==0) return;
      var it=calItem(bar.getAttribute("data-cid")); if(!it) return;
      var lane=bar.parentNode, colW=lane.getBoundingClientRect().width/n;
      var resize=!!ev.target.closest("[data-rs]"), x0=ev.clientX, m0=calSE(it).s, to0=calSE(it).e, moved=false;
      try{ bar.setPointerCapture(ev.pointerId); }catch(e){}
      bar.classList.add("dragging"); ev.preventDefault();
      bar.onpointermove=function(e){
        var dm=Math.round((e.clientX-x0)/colW), m=m0, to=to0;
        if(resize){ to=Math.max(m0, Math.min(b, to0+dm)); } else { dm=Math.max(Math.min(0,a-m0), Math.min(Math.max(0,b-to0), dm)); m=m0+dm; to=to0+dm; }
        bar.style.gridColumn=(Math.max(m,a)-a+1)+" / "+(Math.min(to,b)-a+2); moved= m!==m0 || to!==to0; bar._m=m; bar._to=to;
      };
      bar.onpointerup=function(){
        bar.onpointermove=null; bar.onpointerup=null; bar.classList.remove("dragging");
        if(!moved){ calOpenItem(it.id); return; }
        /* Not saved yet: it waits for Save changes or Discard. */
        var pp=CAL.pend[it.id], base=CAL.items[it.id];
        if(pp && (pp.add || pp.d)){ pp.s=bar._m; pp.e=bar._to; pp.d.s=bar._m; pp.d.e=bar._to; }
        else if(base && bar._m===base.s && bar._to===base.e) delete CAL.pend[it.id];
        else if(base) CAL.pend[it.id]={s:bar._m, e:bar._to, s0:base.s, e0:base.e, title:base.title};
        CAL.msg=""; calRender();
      };
    };
  });
}

/* ---------- Tracking ---------- */
function calNTrack(){
  var y=CAL.year, t=calToday(), all=calItemsOf(y).filter(function(it){ return it.slot==null && (calNat() || calShared(y)); });
  var h='<h3 class="tk-h">1. Where regions could use support</h3><p class="c2-sub" style="margin:-6px 0 10px">What each region still has open. Red is from earlier months, amber is this month.</p><div class="tk-gaps">';
  REGIONS.map(function(r){
    var mine=all.filter(function(it){ return !calNatRun(it) && calApplies(it, r.slot); });
    return {r:r, late:mine.filter(function(it){ return calStatus(it, r.slot)==="late"; }), now:mine.filter(function(it){ return calStatus(it, r.slot)==="now"; })};
  }).sort(function(p,q){ return (q.late.length*10+q.now.length)-(p.late.length*10+p.now.length); }).forEach(function(g){
    var ok=!g.late.length && !g.now.length;
    h+='<section class="tk-g'+(ok? ' ok' : g.late.length? ' bad' : ' warn')+'"><div class="tk-gh"><b>'+esc(g.r.label)+'</b><span>'+(ok? '✓ All caught up' : (g.late.length? g.late.length+' still open' : '')+(g.late.length && g.now.length? ' · ' : '')+(g.now.length? g.now.length+' this month' : ''))+'</span></div>'+
      (ok? '' : '<ul>'+g.late.map(function(it){ var f=calEff(it, g.r.slot); return '<li class="late">'+esc(it.title)+' <small>'+calSpan(f.s,f.e)+'</small></li>'; }).join("")+g.now.map(function(it){ var f=calEff(it, g.r.slot); return '<li class="now">'+esc(it.title)+' <small>'+calSpan(f.s,f.e)+'</small></li>'; }).join("")+'</ul>')+'</section>';
  });
  h+='</div>';
  var lab={late:"Still open",now:"This month",up:"Coming up",done:"Done",nat:"National runs it"};
  var list=all.filter(function(it){ var st=calNatStatus(it); return !CAL.tf || (CAL.tf==="open"? st!=="done" : st===CAL.tf); }).sort(function(p,q){ var o={late:0,now:1,up:2,done:3}; return o[calNatStatus(p)]-o[calNatStatus(q)] || p.e-q.e; });
  h+='<div class="c2-hd" style="margin:22px 0 10px"><h3 class="tk-h" style="margin:0">2. Everything planned across the nation</h3><div class="cal-views">'+[["","All"],["open","Still open"],["done","Done"]].map(function(f){ return '<button type="button" data-ctf="'+f[0]+'" aria-selected="'+(CAL.tf===f[0])+'">'+f[1]+'</button>'; }).join("")+'</div></div>';
  var row=function(it){ var st=calNatStatus(it);
    return '<div class="tk-r" data-cid="'+esc(it.id)+'"><span class="tk-s '+st+'">'+lab[st]+'</span><div><b>'+esc(it.title)+'</b><small>'+(it.step==="theme"? "Theme" : (CAL_STEPS.filter(function(s){ return s[0]===it.step; })[0]||["",""])[1])+' · '+calSpan(it.s,it.e)+'</small>'+calAud(it)+'</div>'+
      (calNatRun(it)? '<span class="tk-nat '+(it.done? 'ok' : '')+'">'+(it.done? '✓ Done' : 'In progress')+'</span>' : calTracker(it))+'</div>'; };
  var any=false;
  calVerts().forEach(function(v){ var l=list.filter(function(it){ return it.v===v.k; }); if(!l.length) return; any=true;
    var op=l.filter(function(it){ return calNatStatus(it)!=="done"; }).length;
    h+='<details class="card ws" open style="--vc:'+esc(v.color)+'"><summary><i></i><b>'+esc(v.label)+'</b><span class="ws-n">'+l.length+' item'+(l.length===1? '' : 's')+(op && CAL.tf!=="open"? ' · '+op+' still open' : '')+'</span></summary>'+l.map(row).join("")+'</details>'; });
  if(!any) h+='<p class="ml-none">Nothing to show.</p>';
  return h;
}
function calRTrack(){
  var r=CAL.slot, y=CAL.year, can=calCanEditSlot(r), items=calRItems(y).filter(function(it){ return it.step!=="theme" || it.slot===r; });
  var cnt={late:0,now:0,done:0}; items.forEach(function(it){ var st=calStatus(it, r); if(cnt[st]!=null) cnt[st]++; });
  var h='<div class="db-top db-r4"><section class="db-c alert"><h4>Still open</h4><div class="db-big">'+cnt.late+'</div></section><section class="db-c"><h4>This month</h4><div class="db-big">'+cnt.now+'</div></section><section class="db-c"><h4>Done</h4><div class="db-big" style="color:#0b7a55">'+cnt.done+'</div></section><section class="db-c"><h4>All items</h4><div class="db-big">'+items.length+'</div></section></div>';
  var lab={late:"Still open",now:"This month",up:"Coming up",done:"Done",nat:"National runs it"};
  calVerts().forEach(function(v){ var l=items.filter(function(it){ return it.v===v.k; }); if(!l.length) return;
    l.sort(function(p,q){ var o={late:0,now:1,up:2,nat:3,done:4}; return o[calStatus(p,r)]-o[calStatus(q,r)] || calEff(p,r).s-calEff(q,r).s; });
    h+='<details class="card ws" open style="--vc:'+esc(v.color)+'"><summary><i></i><b>'+esc(v.label)+'</b><span class="ws-n">'+l.length+' item'+(l.length===1? '' : 's')+'</span></summary>'+l.map(function(it){ var st=calStatus(it, r), f=calEff(it, r);
      return '<div class="tk-r" data-cid="'+esc(it.id)+'"><span class="tk-s '+st+'">'+lab[st]+'</span><div><b>'+esc(it.title)+'</b><small>'+calSpan(f.s,f.e)+'</small>'+calAud(it)+'</div>'+
        (can && !calNatRun(it)? (st==="done"? '<button class="btn small" data-cundone="'+esc(it.id)+'">Undo</button>' : '<button class="btn primary small" data-cdone="'+esc(it.id)+'">Mark done</button>') : '<span></span>')+'</div>'; }).join("")+'</details>'; });
  return h;
}

/* ---------- Requests ---------- */
function calReqHtml(){
  var R=CAL.slot, all=Object.keys(CAL.reqs).map(function(k){ return CAL.reqs[k]; }).filter(function(q){ return !R || q.slot===R; })
    .sort(function(p,q){ return String(q.at||"").localeCompare(String(p.at||"")); });
  var open=all.filter(function(q){ return q.status==="open"; }), done=all.filter(function(q){ return q.status!=="open"; });
  var card=function(q){ var it=CAL.items[q.itemId], v=calV(it? it.v : "");
    var from= it? calSpan(it.s,it.e) : "", to= q.kind==="move"? calSpan(+q.s,+q.e) : q.kind==="skip"? "Not running it this year" : (q.note||"");
    return '<section class="cr'+(q.status!=="open"? ' done' : '')+'"><div class="cr-h"><b>'+esc(calRegLabel(q.slot))+'</b><span class="aud some">'+esc(calReqKind(q))+'</span><small>'+calWhen(q.at)+(q.byName? ' · '+esc(q.byName) : '')+'</small></div>'+
      '<div class="cr-t"><i style="background:'+esc(v.color)+'"></i>'+esc(q.itemTitle||"")+'</div>'+
      (to? '<div class="cr-ch">'+(q.kind==="move"? '<span class="from">'+esc(from)+'</span><span class="ar">→</span>' : '')+'<span class="to">'+esc(to)+'</span></div>' : '')+
      (q.why? '<p class="cr-why">“'+esc(q.why)+'”</p>' : '')+
      (q.reply? '<p class="cr-why" style="font-style:normal"><b>National:</b> '+esc(q.reply)+'</p>' : '')+
      (q.status==="open"? (calNat() && !R? '<div class="cr-b"><button class="btn primary small" data-rq="'+esc(q.id)+'" data-do="ok">Approve</button><button class="btn small" data-rq="'+esc(q.id)+'" data-do="talk">Reply to '+esc(calRegLabel(q.slot))+'</button><button class="btn small" data-rq="'+esc(q.id)+'" data-do="no">Keep as planned</button></div>'
          : (calCanEditSlot(q.slot)? '<div class="cr-b"><span class="cr-st">Waiting for National</span><button class="btn small" data-rq="'+esc(q.id)+'" data-do="withdraw">Withdraw</button></div>' : '<div class="cr-st">Waiting for National</div>'))
        : '<div class="cr-st '+(q.status==="approved"? 'ok' : '')+'">'+(q.status==="approved"? '✓ Approved' : 'Kept as planned')+(q.decidedAt? ' '+calWhen(q.decidedAt) : '')+(q.decidedName? ' by '+esc(q.decidedName) : '')+'</div>')+'</section>'; };
  var h= R? '<p class="c2-sub" style="margin:2px 0 12px">Changes you suggested to National items. Open any National item to suggest one.</p>'
          : '<p class="c2-sub" style="margin:2px 0 12px">Regions can suggest changes from their own calendar. Nothing changes for a region until National approves it, so the national team always knows.</p>';
  h+='<h3 class="tk-h">'+(R? 'Waiting for National' : 'Waiting for you')+' <small style="color:var(--dim);font-weight:600">'+open.length+'</small></h3>'+(open.length? '<div class="cr-l">'+open.map(card).join("")+'</div>' : '<p class="ml-none">All caught up.</p>');
  if(done.length) h+='<h3 class="tk-h" style="margin-top:20px">Already decided</h3><div class="cr-l">'+done.map(card).join("")+'</div>';
  return h;
}
function calDecide(q, ok, reply){
  var it=CAL.items[q.itemId], p=[];
  if(ok && it && q.kind==="move"){ var sh={}; sh[q.slot]={s:+q.s, e:+q.e, why:q.why||""}; p.push(calSaveItem(it.id, {shifts:sh})); }
  if(ok && q.kind==="add" && q.d){ var nd={}; Object.keys(q.d).forEach(function(k){ nd[k]=q.d[k]; }); p.push(calSaveItem(null, nd)); }
  if(ok && it && q.kind==="edit" && q.d){ var ed={}; Object.keys(q.d).forEach(function(k){ ed[k]=q.d[k]; }); p.push(calSaveItem(it.id, ed)); }
  if(ok && it && q.kind==="delete") p.push(db.collection("calitems").doc(it.id).delete());
  if(ok && it && q.kind==="skip"){ var sk={}; sk[q.slot]=true; p.push(calSaveItem(it.id, {skip:sk})); }
  var patch={status: ok? "approved" : "declined", decidedAt:new Date().toISOString(), decidedBy:(currentUser && currentUser.uid)||"", decidedName:calName(), updatedAt:serverNow()};
  if(reply) patch.reply=reply;
  p.push(db.collection("calrequests").doc(q.id).set(patch, {merge:true}));
  return Promise.all(p).catch(calErr);
}

/* ---------- People (region leads) ---------- */
function calPeopleHtml(){
  var R=CAL.slot;
  if(CAL.people===null){ calLoadPeople(); return '<p class="c2-sub">Loading people…</p>'; }
  var lv=function(c){ c=c||"view"; return '<i class="lvl '+(c==="none"? 'none' : c==="view"? 'view' : c==="edit"? 'edit' : 'top')+'">'+({none:"None",view:"View",edit:"Edit",national:"National"}[c]||c)+'</i>'; };
  var h='<div class="ac-note">You are managing <b>'+esc(calRegLabel(R))+'</b>. You can give people in your centers View or Edit access to the calendar. Admin and National access come from National.</div>';
  h+='<section class="card ac-add"><h3>Add someone from '+esc(calRegLabel(R))+'</h3><div class="ac-top"><div><label class="fl" for="cp-email">Email</label><input type="email" id="cp-email" autocomplete="off" placeholder="name@example.org"></div><div><label class="fl" for="cp-lvl">Calendar</label><select id="cp-lvl"><option value="view">View: sees the calendar</option><option value="edit" selected>Edit: adds events and marks them done</option></select></div></div>'+
    '<p class="c2-sub" style="margin:6px 0 0">They also get View access to '+esc(calRegLabel(R))+'\'s bulletin. When they sign in with this email, the access is theirs.</p><div class="mbtns" style="border-top:0;padding-top:6px"><button class="btn primary" id="cp-add">Give access</button><span class="statusline" id="cp-st"></span></div></section>';
  h+='<section class="card"><h3>'+esc(calRegLabel(R))+' people <small style="color:var(--dim);font-weight:600">'+CAL.people.length+'</small></h3><div class="ac-tbl"><div class="ac-th"><span>Person</span><span>Bulletin</span><span>Calendar</span><span></span></div>'+
    CAL.people.map(function(p){ var c=p.cal||"view", fixed= p.uid===(currentUser && currentUser.uid) || p.role==="admin" || p.role==="superadmin" || c==="national" || p.calLead;
      return '<div class="ac-tr"><b>'+esc(p.displayName||p.email||"")+'<small style="display:block;color:var(--dim);font-weight:500">'+esc(p.email||"")+'</small></b><span>'+lv(p.role==="editor"? "edit" : "view")+'</span><span>'+lv(c)+'</span>'+
        (fixed? '<span class="c2-sub">'+(p.calLead? 'Region lead' : '')+'</span>' : '<select data-cpset="'+esc(p.uid)+'"><option value="none"'+(c==="none"? ' selected' : '')+'>None</option><option value="view"'+(c==="view"? ' selected' : '')+'>View</option><option value="edit"'+(c==="edit"? ' selected' : '')+'>Edit</option></select>')+'</div>'; }).join("")+'</div></section>';
  if(CAL.pending && CAL.pending.length) h+='<section class="card"><h3>Waiting for first sign-in</h3>'+CAL.pending.map(function(p){ return '<div class="ac-tr" style="grid-template-columns:1fr auto auto"><b>'+esc(p.email)+'</b><span>'+lv(p.cal)+'</span><button class="btn small" data-cpdel="'+esc(p.email)+'">Remove</button></div>'; }).join("")+'</section>';
  return h;
}
function calLoadPeople(){
  var R=CAL.slot;
  Promise.all([db.collection("userroles").where("region","==",R).get(), db.collection("pendingroles").where("region","==",R).get()]).then(function(res){
    CAL.people=[]; res[0].forEach(function(d){ var x=d.data()||{}; x.uid=d.id; CAL.people.push(x); });
    CAL.people.sort(function(a,b){ return String(a.displayName||a.email).localeCompare(String(b.displayName||b.email)); });
    CAL.pending=[]; res[1].forEach(function(d){ CAL.pending.push(d.data()||{}); });
    calRender();
  }).catch(function(e){ CAL.people=[]; CAL.pending=[]; calErr(e); });
}

/* ---------- Pop-ups ---------- */
function calModal(h){ var b=$("cal-modal-box"); b.innerHTML=h; $("cal-modal").hidden=false; b.querySelectorAll("[data-cclose]").forEach(function(x){ x.onclick=calCloseModal; }); var f=b.querySelector("input[type=text],textarea"); if(f && !f.value) try{ f.focus(); }catch(e){} }
function calCloseModal(){ $("cal-modal").hidden=true; $("cal-modal-box").innerHTML=""; }
function calHead(top, title){ return '<div class="mh"><div>'+top+'<h3>'+title+'</h3></div><button type="button" class="x" data-cclose aria-label="Close">×</button></div>'; }
function calCenterChips(names, sel, attr){
  if(!names.length) return '<p class="c2-sub" style="margin:4px 0">No centers on the JK List for this region yet.</p>';
  return '<div class="rchips">'+names.map(function(c){ return '<label><input type="checkbox" '+attr+' value="'+esc(c)+'"'+(sel && sel.indexOf(c)>=0? ' checked' : '')+'> '+esc(c)+'</label>'; }).join("")+'</div>';
}
/* National "who is it for": all regions, or chosen regions with optional centers. */
function calWhoHtml(it){
  var some=!!(it && it.regions);
  return '<label class="fl">Who is it for?</label><div class="cal-views wp-mode"><button type="button" data-wmode="all" aria-selected="'+(!some)+'">All regions</button><button type="button" data-wmode="some" aria-selected="'+some+'">Chosen regions</button></div>'+
    '<div id="cal-who" class="wp-list"'+(some? '' : ' hidden')+'>'+REGIONS.map(function(r){ var on=some && it.regions.indexOf(r.slot)>=0, cs=it && it.centers && it.centers[r.slot];
      return '<div class="wp-r" data-wr="'+r.slot+'"><label class="wp-n"><input type="checkbox" data-wreg value="'+r.slot+'"'+(on? ' checked' : '')+'> <b>'+esc(r.label)+'</b></label>'+
        '<div class="wp-cc"'+(on? '' : ' hidden')+'><select data-wcmode><option value="all">All centers</option><option value="pick"'+(cs && cs.length? ' selected' : '')+'>Pick centers</option></select><div data-wcs'+(cs && cs.length? '' : ' hidden')+'><span class="c2-sub">Loading centers…</span></div></div></div>'; }).join("")+'</div>'+
    '<p class="hint" style="margin:6px 0 0">All regions puts it on every region\'s calendar automatically.</p>';
}
function calWireWho(box, it){
  box.querySelectorAll("[data-wmode]").forEach(function(b){ b.onclick=function(){ box.querySelectorAll("[data-wmode]").forEach(function(x){ x.setAttribute("aria-selected", String(x===b)); }); $("cal-who").hidden= b.getAttribute("data-wmode")!=="some"; }; });
  box.querySelectorAll(".wp-r").forEach(function(row){
    var slot=+row.getAttribute("data-wr"), cb=row.querySelector("[data-wreg]"), wc=row.querySelector(".wp-cc"), sel=row.querySelector("[data-wcmode]"), cs=row.querySelector("[data-wcs]");
    var fill=function(){ calLoadCenters(slot).then(function(names){ var cur=it && it.centers && it.centers[slot]; cs.innerHTML=calCenterChips(names, cur, 'data-wc'); }); };
    cb.onchange=function(){ wc.hidden=!cb.checked; };
    sel.onchange=function(){ cs.hidden= sel.value!=="pick"; if(!cs.hidden) fill(); };
    if(!cs.hidden) fill();
  });
}
function calReadWho(box){
  var some=box.querySelector('[data-wmode="some"]').getAttribute("aria-selected")==="true";
  if(!some) return {regions:null, centers:null};
  var regs=[], cen={};
  box.querySelectorAll(".wp-r").forEach(function(row){ var slot=+row.getAttribute("data-wr"); if(!row.querySelector("[data-wreg]").checked) return; regs.push(slot);
    if(row.querySelector("[data-wcmode]").value==="pick"){ var l=[].slice.call(row.querySelectorAll("[data-wc]:checked")).map(function(c){ return c.value; }); if(l.length) cen[slot]=l; } });
  return {regions:regs, centers:Object.keys(cen).length? cen : null};
}
/* Add or edit form. kind = theme | national | regional | required. */
function calOpenForm(it, kind, m){
  var R=CAL.slot, isNew=!it, own=!!R;
  it=it||{title:"", v:(calVerts()[0]||{}).k, type:"initiative", step:kind, s:m||0, e:m||0, regions:null, centers:null, freq:"", bulletin:false, notes:""};
  var st=it.step, theme=st==="theme";
  var stepLbl=(CAL_STEPS.filter(function(s){ return s[0]===st; })[0]||["","Item"])[1];
  var h=calHead('<span class="vt" style="color:var(--dim)">'+esc(own? calRegLabel(R) : "National")+' · '+esc(stepLbl)+'</span>', isNew? (theme? 'Add a theme' : own? 'Add a regional event' : 'Add '+(st==="required"? 'a required initiative' : st==="national"? 'a national event' : 'a regional event')) : 'Edit '+esc(it.title))+
    '<label class="fl" for="cf-title">'+(theme? 'Theme' : 'Title')+'</label><input type="text" id="cf-title" value="'+esc(it.title)+'" placeholder="'+(theme? 'e.g. Hurricane Season Readiness' : own? 'e.g. Youth summer camp' : 'e.g. Q2 National Meeting')+'">'+
    '<div class="fgrid"><div><label class="fl" for="cf-v">Work stream</label><select id="cf-v">'+calVertOpts(it.v)+'</select></div>'+
    (theme? '<div></div></div><div class="fgrid"><div><label class="fl" for="cf-s">From</label><select id="cf-s">'+calMonthOpts(it.s)+'</select></div><div><label class="fl" for="cf-e">To</label><select id="cf-e">'+calMonthOpts(it.e)+'</select></div></div>'
      : '<div><label class="fl" for="cf-type">Kind</label><select id="cf-type">'+Object.keys(CAL_TYPES).map(function(k){ return '<option value="'+k+'"'+(calType(it)===k? ' selected' : '')+'>'+CAL_TYPES[k]+'</option>'; }).join("")+'</select></div></div>'+
        '<div class="fgrid"><div><label class="fl" for="cf-s">From</label><select id="cf-s">'+calMonthOpts(it.s)+'</select></div><div><label class="fl" for="cf-e">To</label><select id="cf-e">'+calMonthOpts(it.e)+'</select></div></div>')+
    (st==="required"? '<label class="fl" for="cf-freq">How often</label><input type="text" id="cf-freq" value="'+esc(it.freq||"")+'" placeholder="e.g. Twice a year, by the end of September">' : '')+
    (!own && st!=="national"? calWhoHtml(it) : '')+
    (own && !theme? '<label class="fl">Centers</label><div class="cal-views wp-mode"><button type="button" data-ocm="all" aria-selected="'+!(it.centers && it.centers[R])+'">All '+esc(calRegLabel(R))+' centers</button><button type="button" data-ocm="pick" aria-selected="'+!!(it.centers && it.centers[R])+'">Pick centers</button></div><div id="cf-ocs"'+(it.centers && it.centers[R]? '' : ' hidden')+'><span class="c2-sub">Loading centers…</span></div>' : '')+
    (!theme? '<label class="chkrow" style="display:flex;gap:8px;align-items:center;margin-top:12px"><input type="checkbox" id="cf-bul"'+(it.bulletin? ' checked' : '')+'> Security related (suggest it for the bulletin)</label>' : '')+
    '<label class="fl" for="cf-notes">Notes (optional)</label><textarea id="cf-notes" rows="2" style="width:100%">'+esc(it.notes||"")+'</textarea>'+
    (own? '<p class="hint">Only '+esc(calRegLabel(R))+' sees this. National events and required initiatives are added by National.</p>' : '')+
    '<p class="statusline" id="cf-st"></p><div class="mbtns"><button class="btn primary" id="cf-save">'+(isNew? (own? 'Add to '+esc(calRegLabel(R))+' calendar' : 'Add') : 'Done')+'</button><button class="btn" data-cclose>Cancel</button>'+(!isNew? '<button class="btn danger sp" id="cf-del">Delete</button>' : '')+'</div><p class="hint" style="margin-top:8px">Changes show on the calendar straight away and wait for <b>Save</b>, <b>Discard</b>'+(calCanShare()? ' or <b>Share for approval</b>' : '')+'.</p>';
  calModal(h);
  var box=$("cal-modal-box");
  if(!own && st!=="national") calWireWho(box, it);
  if(own && !theme){
    var fill=function(){ calLoadCenters(R).then(function(n){ $("cf-ocs").innerHTML=calCenterChips(n, it.centers && it.centers[R], 'data-oc'); }); };
    box.querySelectorAll("[data-ocm]").forEach(function(b){ b.onclick=function(){ box.querySelectorAll("[data-ocm]").forEach(function(x){ x.setAttribute("aria-selected", String(x===b)); }); $("cf-ocs").hidden= b.getAttribute("data-ocm")!=="pick"; if(!$("cf-ocs").hidden) fill(); }; });
    if(!$("cf-ocs").hidden) fill();
  }
  $("cf-save").onclick=function(){
    var title=($("cf-title").value||"").trim(); if(!title){ $("cf-st").textContent="Give it a title."; return; }
    var s=+$("cf-s").value, e=Math.max(s, +$("cf-e").value);
    var d={year:it.year||CAL.year, title:title, v:$("cf-v").value, type: theme? "theme" : $("cf-type").value, step:st, s:s, e:e, notes:($("cf-notes").value||"").trim(), slot: own? R : null};
    if(!theme) d.bulletin=$("cf-bul").checked;
    if(st==="required") d.freq=($("cf-freq").value||"").trim();
    if(!own && st!=="national"){ var w=calReadWho(box); if(w.regions && !w.regions.length){ $("cf-st").textContent="Pick at least one region, or choose All regions."; return; } d.regions=w.regions; d.centers=w.centers; }
    if(!own && st==="national"){ d.regions=null; d.centers=null; }
    if(own && !theme){ var pick=box.querySelector('[data-ocm="pick"]').getAttribute("aria-selected")==="true"; var cs=pick? [].slice.call(box.querySelectorAll("[data-oc]:checked")).map(function(c){ return c.value; }) : []; var cc={}; if(cs.length) cc[R]=cs; d.centers=cs.length? cc : null; d.regions=null; }
    if(isNew){ d.shifts=null; d.skip=null; d.done=null; }
    calStage(isNew? null : it.id, it, d); calCloseModal(); calRender();
  };
  var del=$("cf-del"); if(del) del.onclick=function(){
    calStage(it.id, it, null, true); calCloseModal(); calRender();
  };
}
function calOpenItem(id){
  var it=calItem(id); if(!it) return;
  var R=CAL.slot, v=calV(it.v);
  /* Editable straight away: National's items for National users, the region's own items for its editors. */
  if(!R && it.slot==null && calNat()) return calOpenNatItem(it);
  if(R && it.slot===R && calCanEditSlot(R)) return calOpenOwnItem(it);
  var f=calEff(it, R), can=R && calCanEditSlot(R), st=R? calStatus(it, R) : calNatStatus(it);
  var stepLbl=it.step==="theme"? "Theme" : (CAL_STEPS.filter(function(s){ return s[0]===it.step; })[0]||["",""])[1];
  var h=calHead('<span class="vt" style="color:'+esc(v.color)+'">'+esc(v.label)+' · '+esc(stepLbl)+'</span>', esc(it.title))+
    '<dl class="dl"><dt>When</dt><dd>'+calSpan(f.s,f.e)+(f.shifted? ' <span class="odp shp">↪ Moved for '+esc(calRegLabel(R))+'</span>' : '')+'</dd>'+
    '<dt>Set by</dt><dd>'+(it.slot==null? '🔒 National' : esc(calRegLabel(it.slot)))+'</dd>'+
    (it.freq? '<dt>How often</dt><dd>'+esc(it.freq)+'</dd>' : '')+
    (R? '' : '<dt>For</dt><dd>'+esc(calAudTxt(it))+'</dd>')+
    (it.step!=="theme" || it.slot!=null || R? '<dt>Status</dt><dd>'+(calPill(it, R)||'<span class="odp up">Coming up</span>')+'</dd>' : '')+
    (it.notes? '<dt>Notes</dt><dd>'+esc(it.notes)+'</dd>' : '')+'</dl>';
  if(!R && !calNatRun(it)) h+='<label class="fl">Regions done</label>'+calTracker(it);
  if(R && it.slot==null && !calNatRun(it) && it.step!=="theme"){
    var cur=calCentersFor(it, R);
    h+='<label class="fl">Which centers will run it?</label>'+(can? '<div id="ci-cs"><span class="c2-sub">Loading centers…</span></div><div class="mbtns" style="border-top:0;padding-top:4px;margin-top:4px"><button class="btn small" id="ci-csave">Save centers</button><span class="statusline" id="ci-cst"></span></div>' : '<p>'+(cur && cur.length? esc(cur.join(", ")) : 'All centers')+'</p>');
  }
  if(R && it.slot==null && can){
    var open=Object.keys(CAL.reqs).map(function(k){ return CAL.reqs[k]; }).filter(function(q){ return q.itemId===it.id && q.slot===R && q.status==="open"; })[0];
    h+= open? '<div class="ro-note">You suggested: '+esc(calReqKind(open))+(open.kind==="move"? ' to '+calSpan(+open.s,+open.e) : '')+'. Waiting for National.</div>'
      : '<section class="sug"><h4>Suggest a change to National</h4><p class="c2-sub">Nothing changes until National approves. You will see the answer under My requests.</p>'+
        '<div class="fgrid"><div><label class="fl" for="sg-k">What change?</label><select id="sg-k"><option value="move">Move to a different month</option><option value="skip">Skip it this year</option><option value="centers">Change centers</option><option value="other">Something else</option></select></div>'+
        '<div id="sg-mw"><label class="fl" for="sg-s">New month</label><div style="display:flex;gap:6px"><select id="sg-s">'+calMonthOpts(Math.min(11,f.s+1))+'</select><select id="sg-e" aria-label="Until">'+calMonthOpts(Math.min(11,f.s+1+(f.e-f.s)))+'</select></div></div></div>'+
        '<label class="fl" for="sg-why">Why? (helps National decide)</label><input type="text" id="sg-why" placeholder="e.g. Our trainers are only available from May.">'+
        '<div class="mbtns" style="border-top:0;padding-top:6px"><button class="btn primary" id="sg-send">Send to National</button><span class="statusline" id="sg-st"></span></div></section>';
  }
  h+='<div class="mbtns">'+(R && can && !calNatRun(it) && it.step!=="theme"? (st==="done"? '<button class="btn" data-mdone="0">Mark not done</button>' : '<button class="btn primary" data-mdone="1">Mark done</button>') : '')+'<button class="btn" data-cclose>Close</button></div>';
  calModal(h);
  var box=$("cal-modal-box");
  if($("ci-cs")) calLoadCenters(R).then(function(n){ var cur=calCentersFor(it, R); $("ci-cs").innerHTML=calCenterChips(n, cur || n, 'data-ci'); });
  var cs=$("ci-csave"); if(cs) cs.onclick=function(){ var l=[].slice.call(box.querySelectorAll("[data-ci]:checked")).map(function(c){ return c.value; }), all=CAL.centers[R]||[];
    var c={}; c[it.id]= l.length===all.length? firebase.firestore.FieldValue.delete() : l;
    calSetRegion(it.year, R, {centers:c}).then(function(){ $("ci-cst").textContent="Saved."; }).catch(function(e){ $("ci-cst").textContent="Could not save: "+e.message; }); };
  var k=$("sg-k"); if(k) k.onchange=function(){ $("sg-mw").style.visibility= k.value==="move"? "" : "hidden"; };
  var sd=$("sg-send"); if(sd) sd.onclick=function(){
    var kind=k.value, why=($("sg-why").value||"").trim(); if(!why){ $("sg-st").textContent="Add a short reason."; return; }
    var s=+$("sg-s").value, e=Math.max(s, +$("sg-e").value);
    sd.disabled=true;
    db.collection("calrequests").add({year:it.year, slot:R, itemId:it.id, itemTitle:it.title, kind:kind, s:kind==="move"? s : null, e:kind==="move"? e : null, note: kind==="centers"? "Different centers" : "", why:why, status:"open",
      at:new Date().toISOString(), by:(currentUser && currentUser.uid)||"", byName:calName(), createdAt:serverNow()})
      .then(function(){ calCloseModal(); CAL.tab="req"; calRender(); }).catch(function(err){ sd.disabled=false; $("sg-st").textContent="Could not send: "+err.message; });
  };
  box.querySelectorAll("[data-mdone]").forEach(function(b){ b.onclick=function(){ calMarkDone(it, R, b.getAttribute("data-mdone")==="1").then(calCloseModal).catch(calErr); }; });
}
function calOpenOwnItem(it){ calOpenForm(it, it.step); var R=CAL.slot, mb=$("cal-modal-box").querySelector(".mbtns");
  if(it.step!=="theme" && !it._new && mb){ var d=calDone(it, R), b=document.createElement("button"); b.className="btn"+(d? '' : ' primary'); b.textContent=d? "Mark not done" : "Mark done"; b.onclick=function(){ calMarkDone(it, R, !d).then(calCloseModal).catch(calErr); }; mb.insertBefore(b, mb.children[1]); } }
function calOpenNatItem(it){
  calOpenForm(it, it.step);
  var box=$("cal-modal-box"), mb=box.querySelector(".mbtns"), extra='';
  if(it.shifts && Object.keys(it.shifts).length) extra+='<label class="fl">Different month for some regions</label>'+Object.keys(it.shifts).map(function(k){ var x=it.shifts[k]; return '<div class="shx"><span><b>'+esc(calRegLabel(k))+'</b> → '+calSpan(+x.s,+x.e)+(x.why? ' · '+esc(x.why) : '')+'</span><button type="button" class="btn small" data-unshift="'+k+'">Back to national month</button></div>'; }).join("");
  if(it.skip && Object.keys(it.skip).length) extra+='<label class="fl">Skipping this year</label>'+Object.keys(it.skip).map(function(k){ return '<div class="shx"><span><b>'+esc(calRegLabel(k))+'</b></span><button type="button" class="btn small" data-unskip="'+k+'">Put it back</button></div>'; }).join("");
  if(it._new){}
  else if(calNatRun(it)) extra+='<label class="fl">Status (National runs this)</label><div>'+(it.done? '<span class="odp ok">✓ Done '+calWhen(it.done.at)+'</span> <button type="button" class="lnk" data-ndone="0">Undo</button>' : '<button type="button" class="btn small primary" data-ndone="1">Mark done</button>')+'</div>';
  else if(it.step!=="theme") extra+='<label class="fl">Regions done</label>'+calTracker(it);
  if(extra){ var d=document.createElement("div"); d.innerHTML=extra; box.insertBefore(d, mb.previousElementSibling); }
  box.querySelectorAll("[data-unshift]").forEach(function(b){ b.onclick=function(){ var p={}; p[b.getAttribute("data-unshift")]=firebase.firestore.FieldValue.delete(); calSaveItem(it.id, {shifts:p}).then(calCloseModal).catch(calErr); }; });
  box.querySelectorAll("[data-unskip]").forEach(function(b){ b.onclick=function(){ var p={}; p[b.getAttribute("data-unskip")]=firebase.firestore.FieldValue.delete(); calSaveItem(it.id, {skip:p}).then(calCloseModal).catch(calErr); }; });
  box.querySelectorAll("[data-ndone]").forEach(function(b){ b.onclick=function(){ calMarkDone(it, null, b.getAttribute("data-ndone")==="1").then(calCloseModal).catch(calErr); }; });
}
function calReplyModal(q, decide){
  calModal(calHead('<span class="vt" style="color:var(--dim)">'+esc(calRegLabel(q.slot))+'</span>', (decide==="no"? 'Keep as planned: ' : 'Reply about ')+esc(q.itemTitle||""))+
    '<label class="fl" for="rq-msg">Message to '+esc(calRegLabel(q.slot))+'</label><textarea id="rq-msg" rows="4" style="width:100%" placeholder="'+(decide==="no"? 'Thanks for flagging this. We would like to keep it as planned because…' : 'Thanks for flagging this. Could you…')+'">'+esc(q.reply||"")+'</textarea>'+
    '<div class="mbtns"><button class="btn primary" id="rq-send">'+(decide==="no"? 'Keep as planned' : 'Send')+'</button><button class="btn" data-cclose>Cancel</button></div>');
  $("rq-send").onclick=function(){ var msg=($("rq-msg").value||"").trim();
    if(decide==="no") calDecide(q, false, msg).then(calCloseModal);
    else db.collection("calrequests").doc(q.id).set({reply:msg, updatedAt:serverNow()}, {merge:true}).then(calCloseModal).catch(calErr); };
}

/* ---------- Starting a year ---------- */
/* The "2026: Planning and Calendar" sheet. m/to are months 0-11. */
var CAL_SHEET_2026=[
  ["theme","dmt","Tornado Preparedness",3],["theme","iv","National Volunteer Month",3],
  ["theme","ss","National Safety Month",5],["theme","dmt","CPR Week Jun 1-7",5],["theme","dmt","Hurricane season Jun 1",5],
  ["theme","ss","National Night Out Aug 5",7],["theme","youth","International Youth Day Aug 12",7],
  ["theme","dmt","National Preparedness Month",8],["theme","youth","Campus Safety Month",8],
  ["theme","ss","Fire Prevention Month",9],["theme","dmt","AKDN ShakeOut",9],
  ["theme","dmt","Winter Weather Preparedness",10],["theme","ss","Home Security",10],
  ["national","iv","Q1 National Meeting – Richmond",0,0,"meeting"],["national","iv","Q2 National Meeting",4,4,"meeting"],
  ["national","iv","National IV Retreat Jul 24-25",6,6,"meeting"],["national","iv","Q3 National Meeting",8,8,"meeting"],
  ["national","iv","Celebration of Service",8,8,"initiative"],["national","ss","National Train the Trainer (Safety) May 1-3",3,4,"training"],
  ["national","dmt","Disaster Preparedness Week",7,7,"initiative"],
  ["regional","iv","Regional VLOs (NE late Feb · FL, MW Mar 29 · SW, CUS Apr 5 · SE Apr 12)",1,3,"training"],
  ["regional","iv","IV Onboarding revamp",1,4,"initiative"],["regional","iv","Volunteer Survey",2,3,"initiative"],
  ["regional","iv","Harassment / Bullying training",2,4,"initiative"],["regional","iv","Uniform purchasing pilot",4,4,"initiative"],
  ["regional","iv","Finalize IV Handbook · Code of Conduct",5,5,"initiative"],["regional","iv","IV Survey",6,7,"initiative"],
  ["regional","iv","IV Day (FL Aug · SE, SW, MW Labor Day)",7,8,"initiative"],
  ["regional","youth","Monthly Youth Advisory Meeting",2,7,"meeting"],["regional","youth","Youth Settlement Initiative",0,5,"initiative"],
  ["regional","youth","Preparedness for Youth (Jun, Aug, Sep)",5,8,"initiative"],
  ["regional","ss","How to Engage Law Enforcement",2,2,"training"],["regional","ss","Navroz LEO engagement",3,3,"initiative"],
  ["regional","ss","JK EOP simulations",4,4,"initiative"],["regional","ss","Quarterly S&S virtual meeting",5,5,"meeting"],
  ["regional","ss","NOMEX kickoff",9,9,"initiative"],
  ["regional","dmt","How to Conduct Drills (Fire & Tornado)",1,1,"training"],["regional","dmt","CERT and Advanced CERT (Mar, Aug)",2,7,"training"],
  ["regional","dmt","Increase DMT text sign-ups",2,8,"initiative"],["regional","dmt","Quarterly RDM virtual meeting",5,5,"meeting"],
  ["regional","tech","IV Tool rollout (expanded pilot → all regions)",1,9,"initiative"],
  ["required","ss","JK Security Plans completed",2,2,"initiative"],["required","ss","REC Natural Hazard Drill",2,2,"initiative"],
  ["required","ss","Fire Drill – all regions",5,5,"initiative"],["required","ss","JK Natural Hazard Drill",8,8,"initiative"],
  ["required","ss","Annual Drill Report",11,11,"initiative"],["required","dmt","CPR / First Aid in all 7 regions",3,5,"training"]
];
function calStart(how){
  var y=CAL.year, rows=[];
  if(how==="copy"){
    calItemsOf(y-1).filter(function(it){ return it.slot==null; }).forEach(function(it){
      rows.push({year:y, title:it.title, v:it.v, type:it.type, step:it.step, s:it.s, e:it.e, slot:null, regions:it.regions||null, centers:it.centers||null, freq:it.freq||"", bulletin:!!it.bulletin, notes:it.notes||"", shifts:null, skip:null, done:null}); });
  } else {
    CAL_SHEET_2026.forEach(function(r){ var th=r[0]==="theme";
      rows.push({year:y, title:r[2], v:r[1], type: th? "theme" : r[5], step:r[0], s:r[3], e: th? r[3] : r[4], slot:null, regions:null, centers:null, freq:"", bulletin: r[1]==="ss" && !th, notes:"", shifts:null, skip:null, done:null}); });
  }
  if(!rows.length) return;
  CAL.busy=true;
  var chunks=[]; for(var i=0;i<rows.length;i+=400) chunks.push(rows.slice(i,i+400));
  Promise.all(chunks.map(function(ch){ var b=db.batch(); ch.forEach(function(d){ d.createdAt=serverNow(); d.updatedAt=serverNow(); d.updatedBy=(currentUser && currentUser.email)||""; b.set(db.collection("calitems").doc(), d); }); return b.commit(); }))
    .then(function(){ CAL.busy=false; CAL.msg=""; }).catch(function(e){ CAL.busy=false; calErr(e); });
}

/* ---------- wiring ---------- */
/* Print or download the calendar as it is shown (view, filters, unsaved
   changes included). It is drawn to an image at full width, so months
   cut off by scrolling on screen still come out. */
function calExportTitle(){
  var R=calRange(), who= CAL.slot? calRegLabel(CAL.slot) : "National";
  var when= CAL.view==="month"? MONTHS[CAL.m]+" "+CAL.year : CAL.view==="quarter"? "Q"+(R[0]/3+1)+" "+CAL.year : String(CAL.year);
  var f=[]; if(CAL.vert){ var v=calV(CAL.vert); if(v && v.label) f.push(v.label); } if(CAL.ftype && CAL_TYPES[CAL.ftype]) f.push(CAL_TYPES[CAL.ftype]);
  return {title: who+" calendar \u2014 "+when, sub: f.length? "Showing: "+f.join(", ") : "", file:(who+" calendar "+when).replace(/[^A-Za-z0-9]+/g,"-").replace(/^-|-$/g,"")+".pdf"};
}
/* html2canvas cannot read color-mix() results (Chrome reports them as
   color(srgb …)), so the copy it draws gets plain rgba() values. */
function calFixColors(doc){
  var rx=/color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)/g;
  var fix=function(v){ return v.replace(rx, function(_, r, g, b, a){ return "rgba("+Math.round(r*255)+","+Math.round(g*255)+","+Math.round(b*255)+","+(a==null? 1 : +a)+")"; }); };
  var props=["color","background-color","background-image","border-top-color","border-right-color","border-bottom-color","border-left-color","outline-color","box-shadow","text-decoration-color","fill","stroke"];
  var root=doc.getElementById("cal-capture")||doc.body, win=doc.defaultView;
  [root].concat([].slice.call(root.querySelectorAll("*"))).forEach(function(n){
    var cs=win.getComputedStyle(n);
    props.forEach(function(p){ var v=cs.getPropertyValue(p); if(v && v.indexOf("color(")>=0) n.style.setProperty(p, fix(v), "important"); });
    /* inset shadows come out as thick frames there: draw them as borders */
    var sh=fix(cs.getPropertyValue("box-shadow")||"");
    if(sh.indexOf("inset")>=0){
      var m=sh.match(/(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px/);
      if(m){ var col=m[1], x=+m[2], y=+m[3], sp=+m[5];
        n.style.setProperty("box-shadow","none","important");
        if(sp>0) n.style.setProperty("border", sp+"px solid "+col, "important");
        else if(x>0) n.style.setProperty("border-left", x+"px solid "+col, "important");
        else if(x<0) n.style.setProperty("border-right", (-x)+"px solid "+col, "important");
        else if(y<0) n.style.setProperty("border-bottom", (-y)+"px solid "+col, "important");
        else if(y>0) n.style.setProperty("border-top", y+"px solid "+col, "important");
      }
    }
  });
}
function calSnap(){
  var el=$("cal-capture"); if(!el || !window.html2canvas) return Promise.reject(new Error("The print tools are unavailable."));
  var wide=el.querySelectorAll(".pb, .bc"), saved=[];
  wide.forEach(function(w){ saved.push([w, w.style.width, w.style.overflow]); var sw=w.scrollWidth; w.style.width=sw+"px"; w.style.overflow="visible"; });
  var W=Math.max(el.scrollWidth, el.offsetWidth);
  calStackThemes();
  return window.html2canvas(el, {scale:2, backgroundColor:"#ffffff", width:W, windowWidth:Math.max(document.documentElement.clientWidth, W+80), logging:false, onclone:calFixColors})
    .then(function(cv){ saved.forEach(function(s){ s[0].style.width=s[1]; s[0].style.overflow=s[2]; }); calStackThemes(); return cv; },
          function(e){ saved.forEach(function(s){ s[0].style.width=s[1]; s[0].style.overflow=s[2]; }); calStackThemes(); throw e; });
}
function calExport(kind, btn){
  var t=calExportTitle(), lab=btn.innerHTML; btn.disabled=true; btn.textContent= kind==="pdf"? "Preparing\u2026" : "Preparing\u2026";
  calSnap().then(function(cv){
    var img=cv.toDataURL("image/png");
    if(kind==="pdf"){
      if(!(window.jspdf && window.jspdf.jsPDF)) throw new Error("The PDF tools are unavailable.");
      var pdf=new window.jspdf.jsPDF({orientation:"landscape", unit:"pt", format:"letter"});
      var pw=pdf.internal.pageSize.getWidth(), ph=pdf.internal.pageSize.getHeight(), m=30, top=m+34;
      pdf.setFont("helvetica","bold"); pdf.setFontSize(16); pdf.setTextColor(18,41,74); pdf.text(t.title, m, m+12);
      pdf.setFont("helvetica","normal"); pdf.setFontSize(9); pdf.setTextColor(110,120,135);
      pdf.text((t.sub? t.sub+"   \u00b7   " : "")+"Printed "+new Date().toLocaleDateString(undefined,{month:"long", day:"numeric", year:"numeric"}), m, m+26);
      var k=Math.min((pw-2*m)/cv.width, (ph-top-m)/cv.height);
      pdf.addImage(img, "PNG", m, top, cv.width*k, cv.height*k);
      var blob=pdf.output("blob");
      if(typeof saveBlobAs==="function") saveBlobAs(blob, t.file); else { var a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=t.file; a.click(); }
    } else {
      var fr=document.createElement("iframe"); fr.style.cssText="position:fixed;right:0;bottom:0;width:0;height:0;border:0"; document.body.appendChild(fr);
      var d=fr.contentWindow.document;
      d.open(); d.write('<!doctype html><html><head><title>'+esc(t.title)+'</title><style>@page{size:landscape;margin:12mm}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#12294a}h1{font-size:18px;margin:0 0 2px}p{font-size:11px;color:#6e7887;margin:0 0 10px}img{width:100%;height:auto;max-height:165mm;object-fit:contain;object-position:left top}</style></head><body><h1>'+esc(t.title)+'</h1>'+(t.sub? '<p>'+esc(t.sub)+'</p>' : '<p>&nbsp;</p>')+'<img src="'+img+'"></body></html>'); d.close();
      var go=function(){ try{ fr.contentWindow.focus(); fr.contentWindow.print(); }catch(e){} setTimeout(function(){ fr.remove(); }, 60000); };
      var im=d.querySelector("img"); if(im.complete) setTimeout(go, 50); else im.onload=go;
    }
  }).catch(function(e){ calErr(e); }).then(function(){ btn.disabled=false; btn.innerHTML=lab; });
}
function calWire(){
  var rp=$("cal-regpick");
  if(rp) rp.onchange=function(){
    var v=rp.value, slot= v==="national"? null : +v;
    if(calPendCount()){ rp.value= CAL.slot? String(CAL.slot) : "national"; calAskPend(function(){ rp.value=v; rp.onchange(); }); return; }
    if(!calNat()){ if(slot) switchRegion(slot); return; } /* a user with a few regions: the calendar follows their region */
    CAL.pickBase= (NAT.active || !state.slot)? null : state.slot;
    CAL.pick=slot;
    if(slot!==CAL.slot){ CAL.slot=slot; CAL.step="theme"; CAL.tab="dash"; CAL.people=null; }
    calSetHeader();
    calRender();
  };
  var root=$("cal-root"); if(!root) return;
  var q=function(sel, fn){ root.querySelectorAll(sel).forEach(fn); };
  var ex=$("cal-errx"); if(ex) ex.onclick=function(){ CAL.err=""; calRender(); };
  q("[data-ctab]", function(b){ b.onclick=function(){ CAL.tab=b.getAttribute("data-ctab"); CAL.msg=""; CAL.undo=null; if(CAL.tab==="people") CAL.people=null; calRender(); window.scrollTo(0,0); }; });
  q("[data-cy]", function(b){ b.onclick=function(){ CAL.year+= +b.getAttribute("data-cy"); CAL.msg=""; CAL.undo=null; calSubscribe(); calRender(); }; });
  q("[data-cstep]", function(b){ b.onclick=function(){ CAL.step=b.getAttribute("data-cstep"); CAL.tab="plan"; calRender(); }; });
  q("[data-goreview]", function(b){ b.onclick=function(){ CAL.tab="plan"; CAL.step="review"; calRender(); }; });
  q("[data-cview]", function(b){ b.onclick=function(){ CAL.view=b.getAttribute("data-cview"); CAL.msg=""; CAL.undo=null; calRender(); }; });
  q("[data-cmonth]", function(b){ b.onclick=function(){ CAL.m=+b.getAttribute("data-cmonth"); CAL.view="month"; calRender(); }; });
  q("[data-cnav]", function(b){ b.onclick=function(){ var n=+b.getAttribute("data-cnav");
    if(CAL.view==="year"){ CAL.year+=n; calSubscribe(); }
    else { var step=CAL.view==="quarter"? 3 : 1, m=CAL.m+step*n; if(m<0){ CAL.year--; m+=12; calSubscribe(); } else if(m>11){ CAL.year++; m-=12; calSubscribe(); } CAL.m=m; }
    CAL.msg=""; CAL.undo=null; calRender(); }; });
  var fv=$("cal-fvert"); if(fv) fv.onchange=function(){ CAL.vert=fv.value; calRender(); };
  var ft=$("cal-ftype"); if(ft) ft.onchange=function(){ CAL.ftype=ft.value; calRender(); };
  q("[data-ctf]", function(b){ b.onclick=function(){ CAL.tf=b.getAttribute("data-ctf"); calRender(); }; });
  q("[data-cid]", function(b){ if(b.classList.contains("drag")) return; b.onclick=function(e){ e.stopPropagation(); calOpenItem(b.getAttribute("data-cid")); }; });
  q("[data-cadd]", function(b){ b.onclick=function(){ calOpenForm(null, b.getAttribute("data-cadd"), +b.getAttribute("data-m")||0); }; });
  q("[data-cdone]", function(b){ b.onclick=function(e){ e.stopPropagation(); var it=CAL.items[b.getAttribute("data-cdone")]; if(it){ b.disabled=true; calMarkDone(it, CAL.slot, true).catch(calErr); } }; });
  q("[data-cundone]", function(b){ b.onclick=function(e){ e.stopPropagation(); var it=CAL.items[b.getAttribute("data-cundone")]; if(it) calMarkDone(it, CAL.slot, false).catch(calErr); }; });
  q("[data-cconfirm]", function(b){ b.onclick=function(){ var on=b.getAttribute("data-cconfirm")==="1"; b.disabled=true;
    calSetRegion(CAL.year, CAL.slot, {confirmed: on? calStamp() : null}).catch(calErr); }; });
  q("[data-cshare]", function(b){ b.onclick=function(){ var on=b.getAttribute("data-cshare")==="1", p={}; p[String(CAL.year)]={shared:on, sharedAt: on? new Date().toISOString() : null, by:calName()};
    b.disabled=true; calSaveSettings({plans:p}).catch(calErr); }; });
  q("[data-cclear]", function(b){ b.onclick=function(){ calClearYearModal(CAL.year); }; });
  q("[data-cstart]", function(b){ b.onclick=function(){ if(CAL.busy) return; b.disabled=true; b.textContent="Adding…"; calStart(b.getAttribute("data-cstart")); }; });
  q("[data-rq]", function(b){ b.onclick=function(e){ e.stopPropagation(); var r=CAL.reqs[b.getAttribute("data-rq")], d=b.getAttribute("data-do"); if(!r) return;
    if(d==="ok"){ b.disabled=true; calDecide(r, true, ""); }
    else if(d==="no") calReplyModal(r, "no");
    else if(d==="talk") calReplyModal(r, "talk");
    else if(d==="withdraw") db.collection("calrequests").doc(r.id).delete().catch(calErr); }; });
  /* People (region leads) */
  var add=$("cp-add"); if(add) add.onclick=function(){
    var email=($("cp-email").value||"").trim().toLowerCase(), lvl=$("cp-lvl").value, st=$("cp-st");
    if(!email || email.indexOf("@")<1){ st.textContent="Enter a valid email address."; return; }
    var known=(CAL.people||[]).filter(function(p){ return String(p.email||"").toLowerCase()===email; })[0];
    var p= known? db.collection("userroles").doc(known.uid).update({cal:lvl, updatedAt:serverNow()})
      : db.collection("pendingroles").doc(email).set({email:email, role:"reader", region:CAL.slot, sections:null, approve:false, cal:lvl, calLead:false, updatedAt:serverNow(), assignedBy:(currentUser && currentUser.email)||""});
    add.disabled=true;
    p.then(function(){ CAL.people=null; calRender(); }).catch(function(e){ add.disabled=false; st.textContent="Could not save: "+e.message+(known? "" : " (If this person already has access from another region, ask National.)"); });
  };
  q("[data-cpset]", function(s){ s.onchange=function(){ db.collection("userroles").doc(s.getAttribute("data-cpset")).update({cal:s.value, updatedAt:serverNow()}).then(function(){ CAL.people=null; calRender(); }).catch(calErr); }; });
  q("[data-cpdel]", function(b){ b.onclick=function(){ db.collection("pendingroles").doc(b.getAttribute("data-cpdel")).delete().then(function(){ CAL.people=null; calRender(); }).catch(calErr); }; });
  if(CAL.tab==="cal" && CAL.view!=="month") calWireDrag(root);
  var cpr=$("cal-print"); if(cpr) cpr.onclick=function(){ calExport("print", cpr); };
  var cpd=$("cal-pdf"); if(cpd) cpd.onclick=function(){ calExport("pdf", cpd); };
  var ps=$("cal-psave"); if(ps) ps.onclick=function(){ ps.disabled=true; calSavePend().catch(function(){ ps.disabled=false; }); };
  var psh=$("cal-pshare"); if(psh) psh.onclick=function(){ psh.disabled=true; calSharePend().catch(function(){ psh.disabled=false; }); };
  var pd=$("cal-pdisc"); if(pd) pd.onclick=function(){ CAL.pend={}; CAL.msg=""; calRender(); };
}

/* ---------- opening the page ---------- */
/* The calendar follows the drawer's region picker: National (or no
   region) shows the national calendar, a region shows that region's. */
function calModeFromPicker(){
  var al=allowedRegions();
  if(al && !calNat()) return al.indexOf(state.slot)>=0? state.slot : al[0]; /* a regional user sees their own region(s) */
  /* A National-level user can switch to any region's calendar from the
     "View" menu in the calendar header (CAL.pick); null = National. */
  var base= (NAT.active || !state.slot)? null : state.slot;
  if(CAL.pick!==undefined && !calNat()) CAL.pick=undefined; /* only National-level users can switch */
  if(CAL.pick!==undefined){
    if(CAL.pickBase===base) return CAL.pick;
    CAL.pick=undefined; /* the drawer's region changed since: follow it again */
  }
  return base;
}
function openCalendar(){
  if(!calOn()) return;
  closeDrawer();
  if(typeof edDirty!=="undefined" && edDirty && typeof guardLeave==="function"){ guardLeave(openCalendar, function(){ renderDrawer(); }); return; }
  ANA.active=false;
  CAL.active=true;
  CAL.pick=undefined; /* opening from the drawer starts on the drawer's region */
  var slot=calModeFromPicker();
  if(CAL.slot!==slot){ CAL.slot=slot; CAL.step="theme"; CAL.tab="dash"; CAL.people=null; }
  if(CAL.year==null){ var t=calToday(); CAL.year=t.y; CAL.m=t.m; if(window.innerWidth<700) CAL.view="month"; } /* phones open on the Month list */
  calSubscribe();
  document.body.classList.add("cal-active");
  renderDrawer();
  applyRegionGate();
  calRender();
  window.scrollTo(0,0);
}
function calLeave(){ if(!CAL.active) return; CAL.active=false; document.body.classList.remove("cal-active"); var p=$("panel-calendar"); if(p) p.hidden=true; }
/* Called by applyRegionGate: show the calendar page over the region's pages. */
function calApplyGate(){
  var p=$("panel-calendar"); if(!p) return;
  var show=CAL.active && !!currentUser && calOn();
  p.hidden=!show;
  if(!show) return;
  ALL_VIEWS.forEach(function(v){ var el=$("panel-"+v); if(el) el.hidden=true; });
  ["panel-noregion","panel-national","panel-analytics"].forEach(function(id){ var el=$(id); if(el) el.hidden=true; });
  var vb=document.querySelector(".views"); if(vb) vb.style.display="none";
  var ss=$("seed-slot"); if(ss) ss.style.display="none";
  var slot=calModeFromPicker();
  if(slot!==CAL.slot){ CAL.slot=slot; CAL.step="theme"; CAL.tab="dash"; CAL.people=null; calRender(); }
}
function calHeaderText(){ return CAL.slot? calRegLabel(CAL.slot) : "National"; }
function calSetHeader(){
  var hr=$("hdr-region"), sb=$("hdr-sub"); if(!hr || !CAL.active) return;
  hr.textContent="Calendar"; if(sb){ sb.textContent=""; sb.hidden=true; } /* the page heading names the region */
}
function calSignedOut(){ CAL.pend={}; calUnsub(); calLeave(); CAL.items={}; CAL.regs={}; CAL.reqs={}; CAL.settings=null; CAL.centers={}; CAL.people=null; }
document.addEventListener("keydown",function(e){ if(e.key==="Escape" && $("cal-modal") && !$("cal-modal").hidden) calCloseModal(); });
(function(){ var m=$("cal-modal"); if(m) m.addEventListener("click",function(e){ if(e.target===m) calCloseModal(); }); })();

/* ---------- Clear a whole year (Admin / Super Admin only) ---------- */
function calClearYearModal(y){
  if(!isAdmin()) return;
  var items=Object.keys(CAL.items).filter(function(id){ return CAL.items[id].year===y; });
  var own=items.filter(function(id){ return CAL.items[id].slot!=null; }).length;
  calModal(calHead('<span class="vt" style="color:#b42318">Admin</span>', 'Clear the whole '+y+' calendar?')+
    '<p>This deletes everything in '+y+' for every region:</p><ul style="margin:6px 0 10px 18px;line-height:1.6">'+
    '<li>'+(items.length-own)+' National items (themes, events, required initiatives)</li><li>'+own+' items regions added themselves</li><li>Every region\'s done marks, chosen centers and confirmation</li><li>All change requests for '+y+'</li></ul>'+
    '<p><b>This cannot be undone.</b> Type <b>'+y+'</b> to confirm.</p><input type="text" id="cy-confirm" autocomplete="off" inputmode="numeric" placeholder="'+y+'">'+
    '<p class="statusline" id="cy-st"></p><div class="mbtns"><button class="btn danger" id="cy-go" disabled>Clear '+y+'</button><button class="btn" data-cclose>Cancel</button></div>');
  var inp=$("cy-confirm"), go=$("cy-go");
  inp.oninput=function(){ go.disabled= inp.value.trim()!==String(y); };
  go.onclick=function(){ go.disabled=true; $("cy-st").textContent="Clearing\u2026"; calClearYear(y).then(function(n){ calCloseModal(); CAL.msg='The '+y+' calendar was cleared ('+n+' records removed).'; calRender(); if($("setup-tab-calendar") && !$("setup-tab-calendar").hidden) renderCalSetup(); }).catch(function(e){ go.disabled=false; $("cy-st").textContent="Could not clear: "+e.message; }); };
}
function calClearYear(y){
  if(!isAdmin()) return Promise.reject(new Error("Only an Admin or Super Admin can clear a year."));
  return Promise.all([
    db.collection("calitems").where("year","==",y).get(),
    db.collection("calregion").where("year","==",y).get(),
    db.collection("calrequests").where("year","==",y).get()
  ]).then(function(res){
    var refs=[]; res.forEach(function(q){ q.forEach(function(d){ refs.push(d.ref); }); });
    var chunks=[]; for(var i=0;i<refs.length;i+=400) chunks.push(refs.slice(i,i+400));
    return Promise.all(chunks.map(function(ch){ var b=db.batch(); ch.forEach(function(r){ b.delete(r); }); return b.commit(); })).then(function(){
      var p={}; p[String(y)]=firebase.firestore.FieldValue.delete();
      Object.keys(CAL.pend).forEach(function(id){ if(CAL.items[id] && CAL.items[id].year===y) delete CAL.pend[id]; });
      return calSaveSettings({plans:p}).then(function(){ return refs.length; });
    });
  });
}

/* ---------- Setup > Calendar (admins) ---------- */
function renderCalSetup(){
  var host=$("setup-tab-calendar"); if(!host) return;
  if(CAL.settings===null && currentUser){ CAL.year=CAL.year||calToday().y; calSubscribe(); }
  var verts=calVerts(), y=calToday().y, cnt=function(k){ return Object.keys(CAL.items).filter(function(id){ var it=CAL.items[id]; return it.v===k && it.year===y; }).length; };
  var h='<div class="calx"><div class="st-grid">';
  h+='<section class="card st-c st-wide"><h3>1. Work streams</h3><p class="c2-sub">Each has one color, used everywhere in the calendar. Items marked as security related are suggested for the bulletin.</p>'+
    verts.map(function(v,i){ return '<div class="st-v"><input type="color" value="'+esc(v.color)+'" data-vcol="'+i+'" aria-label="Color for '+esc(v.label)+'"><div><input type="text" value="'+esc(v.label)+'" data-vlab="'+i+'" aria-label="Name"><small>'+cnt(v.k)+' item'+(cnt(v.k)===1? '' : 's')+' in '+y+'</small></div>'+
      '<label class="chkrow" style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" data-vsec="'+i+'"'+(v.security? ' checked' : '')+'> Security</label>'+
      (cnt(v.k)? '<span></span>' : '<button type="button" class="btn small" data-vdel="'+i+'">Remove</button>')+'</div>'; }).join("")+
    '<div class="c2-addv"><input type="text" id="cs-new" placeholder="New work stream, e.g. Health & Wellness"><span class="st-col"><input type="color" id="cs-col" value="#be185d" aria-label="Color"></span><button class="btn" id="cs-add">Add</button></div>'+
    '<div class="mbtns" style="border-top:0"><button class="btn primary" id="cs-save">Save work streams</button><span class="statusline" id="cs-st"></span></div></section>';
  h+='<section class="card st-c"><h3>2. Planning years</h3><p class="c2-sub">National plans a year on the Calendar page (Plan tab), shares it, and each region confirms.</p>'+
    [y, y+1].map(function(yy){ var p=calPlan(yy), n=Object.keys(CAL.items).filter(function(id){ return CAL.items[id].year===yy && CAL.items[id].slot==null; }).length, c=REGIONS.filter(function(r){ return calReg(yy, r.slot).confirmed; }).length;
      return '<div class="st-link"><div><b>'+yy+'</b><small>'+n+' national item'+(n===1? '' : 's')+' · '+(p.shared? 'shared '+calWhen(p.sharedAt)+' · '+c+' of 7 confirmed' : 'not shared yet')+'</small></div><span class="cal-pb"><button class="btn small" data-csyear="'+yy+'">Open</button>'+(n || Object.keys(CAL.items).some(function(id){ return CAL.items[id].year===yy; })? '<button class="btn small danger" data-csclear="'+yy+'">Clear year</button>' : '')+'</span></div>'; }).join("")+'</section>';
  h+='<section class="card st-c"><h3>3. Regions, centers and access</h3><p class="c2-sub">Nothing to set up twice: centers come from the JK List, and people from Roles &amp; Users.</p>'+
    '<div class="st-link"><div><b>Centers</b><small>From each region\'s JK List</small></div><button class="btn small" data-setupgo="jk">Open JK List</button></div>'+
    '<div class="st-link"><div><b>Who can see and edit the calendar</b><small>Calendar access is on Roles &amp; Users, next to bulletin access</small></div><button class="btn small" id="cs-users">Roles &amp; Users</button></div></section>';
  host.innerHTML=h+'</div></div>';
  var work=verts.map(function(v){ return {k:v.k, label:v.label, color:v.color, security:!!v.security}; });
  var read=function(){ host.querySelectorAll("[data-vlab]").forEach(function(x){ var i=+x.getAttribute("data-vlab"); work[i].label=x.value.trim()||work[i].label; });
    host.querySelectorAll("[data-vcol]").forEach(function(x){ work[+x.getAttribute("data-vcol")].color=x.value; });
    host.querySelectorAll("[data-vsec]").forEach(function(x){ work[+x.getAttribute("data-vsec")].security=x.checked; }); };
  var save=function(){ read(); $("cs-st").textContent="Saving…"; calSaveSettings({verts:work}).then(function(){ $("cs-st").textContent="Saved."; }).catch(function(e){ $("cs-st").textContent="Could not save: "+e.message; }); };
  $("cs-save").onclick=save;
  $("cs-add").onclick=function(){ var n=($("cs-new").value||"").trim(); if(!n) return; read(); var k=n.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||("ws"+Date.now());
    while(work.some(function(v){ return v.k===k; })) k+="-2"; work.push({k:k, label:n, color:$("cs-col").value, security:false}); calSaveSettings({verts:work}).then(renderCalSetup).catch(function(e){ $("cs-st").textContent="Could not save: "+e.message; }); };
  host.querySelectorAll("[data-vdel]").forEach(function(b){ b.onclick=function(){ read(); work.splice(+b.getAttribute("data-vdel"),1); calSaveSettings({verts:work}).then(renderCalSetup).catch(function(e){ $("cs-st").textContent="Could not save: "+e.message; }); }; });
  host.querySelectorAll("[data-csyear]").forEach(function(b){ b.onclick=function(){ CAL.year=+b.getAttribute("data-csyear"); CAL.tab="plan"; CAL.step="review"; if(state.slot && !regionLimited()){ setNational(true); } openCalendar(); }; });
  host.querySelectorAll("[data-csclear]").forEach(function(b){ b.onclick=function(){ calClearYearModal(+b.getAttribute("data-csclear")); }; });
  host.querySelectorAll("[data-setupgo]").forEach(function(b){ b.onclick=function(){ var t=document.querySelector('[data-setuptab="jk"]'); if(t) t.click(); }; });
  var cu=$("cs-users"); if(cu) cu.onclick=function(){ $("dr-users").click(); };
}
