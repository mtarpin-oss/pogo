// POGO Hockey League : site indépendant (GitHub Pages + Supabase)
const LIM={F:14,D:7,G:2};
const GRP={F:"Attaquants",D:"Défenseurs",G:"Gardiens"};
const SK=[["b","B","Buts"],["p","A","Passes"],["tc","CH","Tours du chapeau"]];
const COLS={F:SK,D:SK,G:[["v","V","Victoires en temps réglementaire"],["vp","VP","Victoires en prolongation ou en fusillade"],["dp","DP","Défaites en prolongation"],["df","DF","Défaites en fusillade"],["bl","BL","Blanchissages"],["p","A","Passes"],["b","B","Buts"]]};
const MAXT=10;
const BASEDAY="2026-12-08";
const RULES=[
 ["Attaquant ou défenseur · but",2],["Attaquant ou défenseur · passe",1],["Attaquant ou défenseur · tour du chapeau (bonus)",5],
 ["Gardien · victoire en temps réglementaire",3],["Gardien · victoire en prolongation ou en fusillade",3],["Gardien · défaite en prolongation",1],["Gardien · défaite en fusillade",1],["Gardien · blanchissage",5],["Gardien · passe",2],["Gardien · but",10]];
const KEYS=["b","p","tc","v","vp","dp","df","bl"];

const CFG=window.POGO_CONFIG||{};
let SB=null,SESSION=null,ME=null,MYNAME="",OWNER=false,CONNECTED=false,LOADERR="";
let POOL={name:"POGO Hockey League",cap:104000000,updated:""},TEAMS=[],STATS={},NHL={list:[],updated:""},SAL={};
let ROWS={},PID={},NAMEIDX={},ALTIDX={};
let view=(location.hash||"#classement").slice(1);
if(!["classement","equipes","echanges","regles"].includes(view))view="classement";
let TR={team:null,out:null,inn:null,q:"",busy:false},PEND=null;
let MODE="login",AUTHMSG="",AUTHBUSY=false;

const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const norm=s=>String(s||"").normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/[^a-z]/g,"");
const alt=(name,pos)=>{const w=String(name).trim().split(/\s+/);return norm(w.slice(1).join(" "))+"|"+norm(w[0]).slice(0,1)+"|"+pos};
const money=n=>((n||0)/1e6).toLocaleString("fr-CA",{minimumFractionDigits:2,maximumFractionDigits:2})+" M$";
const fdate=d=>{if(!d)return"";const x=new Date(d+"T12:00:00");return isNaN(x)?d:x.toLocaleDateString("fr-CA",{day:"numeric",month:"short",year:"numeric"})};
const $=id=>document.getElementById(id);
const Z={b:0,p:0,tc:0,v:0,vp:0,dp:0,df:0,bl:0};

// ---------- Points ----------
// Total d'une inscription = points officiels au 8 déc. 2026 (base) + matchs joués pendant qu'elle est active.
function pidOf(p){
  if(p.pid)return String(p.pid);
  const k=p.k||norm(p.name)+"|"+p.pos;
  if(NAMEIDX[k])return NAMEIDX[k];
  const a=ALTIDX[alt(p.name,p.pos)];return a||null}
function computeStats(){
  const S={};
  for(const t of TEAMS)for(const p of t.players){
    const s={...Z};for(const k of KEYS)s[k]=(p.base&&p.base[k])||0;
    const frozen=p.res&&!p.until; // inactif avant le 8 déc. : points gelés
    const id=pidOf(p);
    if(!frozen&&id&&ROWS[id]){
      const from=p.since||BASEDAY,to=p.until||"9999-12-31";
      for(const r of ROWS[id])if(r[0]>=from&&r[0]<to)KEYS.forEach((k,i)=>s[k]+=r[3+i]||0)}
    S[p.id]=s}
  STATS=S}
const st=p=>STATS[p.id]||Z;
const pScore=p=>{const s=st(p);return p.pos==="G"?s.v*3+s.vp*3+s.dp+s.df+s.bl*5+s.p*2+s.b*10:s.b*2+s.p+s.tc*5};
const tScore=t=>t.players.reduce((a,p)=>a+pScore(p),0);
const payroll=t=>t.players.reduce((a,p)=>a+(p.res?0:(p.sal||0)),0);
const cnt=(t,k)=>t.players.filter(p=>p.pos===k&&!p.res).length;
const myTeam=()=>ME?TEAMS.find(t=>t.owner_id===ME):null;
const canManage=t=>!!t&&!!ME&&(OWNER||t.owner_id===ME);
const salOf=r=>{const o=SAL[norm(r[0])+"|"+r[2]];return o!=null?o:r[3]};
function say(t,ok){$("msg").innerHTML=t?`<div class="msg${ok?" ok":""}">${esc(t)}</div>`:""}
function go(v){view=v;history.replaceState(null,"","#"+v);say("");render()}
const errText=e=>(e&&(e.message||e.error_description))||"Erreur inconnue";

// ---------- Vues ----------
function who(){
  const mt=myTeam(),nm=esc(MYNAME||"vous");let h;
  if(mt)h=`Connecté : <b>${nm}</b>${OWNER?" (commissaire)":""} · Votre équipe : <b>${esc(mt.name)}</b> <button class="btn sm" data-a="goTrade">Faire un échange</button>`;
  else if(OWNER)h=`Connecté : <b>${nm}</b> (commissaire) · vous pouvez gérer toutes les équipes.`;
  else h=`Connecté : <b>${nm}</b> · aucune équipe n’est associée à votre compte. Réclamez la vôtre dans l’onglet Équipes.`;
  $("who").innerHTML=h+` <button class="btn ghost sm" data-a="logout">Se déconnecter</button>`}

function summary(t){
  const pr=payroll(t),over=pr>POOL.cap;
  return`<div class="stats"><span>Masse salariale : <b class="${over?"over":""}">${money(pr)}</b> sur ${money(POOL.cap)}${over?` <span class="over">(dépasse de ${money(pr-POOL.cap)})</span>`:` (reste ${money(POOL.cap-pr)})`}</span>
  <span>Formation : <b>${cnt(t,"F")}/14</b> A · <b>${cnt(t,"D")}/7</b> D · <b>${cnt(t,"G")}/2</b> G</span>
  <span>Échanges : <b class="${(t.trades||0)>=MAXT?"over":""}">${t.trades||0}/${MAXT}</b></span></div>`}

const sorted=()=>[...TEAMS].sort((a,b)=>tScore(b)-tScore(a));
function classement(){
  if(!TEAMS.length)return`<div class="card empty">${CONNECTED?"Aucune équipe.":"Chargement des équipes…"}</div>`;
  return sorted().map((t,i)=>{
    const rows=["F","D","G"].map(k=>{const ps=t.players.filter(p=>p.pos===k).sort((a,b)=>(!!a.res-!!b.res)||pScore(b)-pScore(a));if(!ps.length)return"";
      return`<div class="grp sm"><span>${GRP[k]}</span><span>${ps.reduce((a,p)=>a+pScore(p),0)} pts</span></div><div class="scroll"><table><tr><th>Joueur</th><th>Salaire</th><th>Pts</th></tr>${ps.map(p=>`<tr class="${p.res?"inactive":""}"><td>${esc(p.name)}${p.res?'<span class="inl">Inactif</span>':""}</td><td>${p.res?"—":money(p.sal)}</td><td><b>${pScore(p)}</b></td></tr>`).join("")}</table></div>`}).join("");
    return`<details class="card ${i===0&&tScore(t)>0?"first":""}"><summary class="rank"><span class="pos">${i+1}</span><span class="tn"><b>${esc(t.name)}</b><span>${esc(t.owner||"")}</span></span><span class="pts">${tScore(t)}<small>points</small></span></summary>${summary(t)}${rows}</details>`}).join("")}

function equipes(){
  if(!TEAMS.length)return`<div class="card empty">${CONNECTED?"Aucune équipe.":"Chargement des équipes…"}</div>`;
  const mt=myTeam();
  return[...TEAMS].sort((a,b)=>(a.ord||0)-(b.ord||0)).map(t=>{
    const acct=t.owner_id?`Compte : <b>${esc(t.owner_name||"membre associé")}</b>${t.owner_id===ME?" (vous)":""}`:"Compte : <i>non réclamée</i>";
    let act="";
    if(ME&&!mt&&!t.owner_id)act=`<button class="btn sm" data-a="claim" data-t="${esc(t.id)}">C’est mon équipe</button>`;
    if(OWNER&&t.owner_id)act+=` <button class="btn ghost sm" data-a="release" data-t="${esc(t.id)}">Libérer le compte</button>`;
    if(canManage(t))act+=` <button class="btn sm" data-a="tradeFor" data-t="${esc(t.id)}">Faire un échange</button>`;
    return`<div class="card"><div class="head"><b>${esc(t.name)}</b><span class="acts">${act}</span></div>
    <p class="owner">${esc(t.owner||"")} · ${acct}</p>${PEND&&PEND.t===t.id?`<div class="confirm"><p>${PEND.a==="claim"?"Associer « "+esc(t.name)+" » à votre compte ? Seul le commissaire pourra défaire ce lien.":"Retirer le lien entre « "+esc(t.name)+" » et son compte ?"}</p><div class="tools" style="padding:0"><button class="btn sm" data-a="okPend">Confirmer</button><button class="btn ghost sm" data-a="cancelPend">Annuler</button></div></div>`:""}${summary(t)}
    ${["F","D","G"].map(k=>{const ps=t.players.filter(p=>p.pos===k).sort((a,b)=>(!!a.res-!!b.res)||pScore(b)-pScore(a));
      return`<div class="grp"><span>${GRP[k]}</span><span class="${cnt(t,k)>LIM[k]?"over":""}">${cnt(t,k)}/${LIM[k]}${ps.length>cnt(t,k)?" + "+(ps.length-cnt(t,k))+" inactif"+(ps.length-cnt(t,k)>1?"s":""):""}</span></div>`+(ps.length?`<div class="scroll"><table><tr><th>Joueur</th><th>Salaire</th>${COLS[k].map(c=>`<th><abbr title="${c[2]}">${c[1]}</abbr></th>`).join("")}<th>Pts</th></tr>${ps.map(p=>{const s=st(p);return`<tr class="${p.res?"inactive":""}"><td>${esc(p.name)}${p.res?`<span class="inl">Inactif${p.until?" depuis le "+fdate(p.until):""}</span>`:(p.since?`<span class="sub2">acquis le ${fdate(p.since)}</span>`:"")}</td><td>${money(p.sal)}</td>${COLS[k].map(c=>`<td>${s[c[0]]||0}</td>`).join("")}<td><b>${pScore(p)}</b></td></tr>`}).join("")}</table></div>`:"")}).join("")}</div>`}).join("")+
  `<p class="note">B : buts · A : passes · CH : tours du chapeau · V : victoires · VP : victoires en prolongation ou en fusillade · DP : défaites en prolongation · DF : défaites en fusillade · BL : blanchissages · Inactif (surligné en rouge) : joueur échangé, ses points sont gelés et ne comptent plus dans la masse salariale.</p>`}

function taken(){const s=new Set();TEAMS.forEach(t=>t.players.forEach(p=>{if(!p.res)s.add(p.k||norm(p.name)+"|"+p.pos)}));return s}
function available(pos){
  const tk=taken(),q=norm(TR.q);
  return(NHL.list||[]).filter(r=>r[2]===pos&&!tk.has(norm(r[0])+"|"+r[2])&&(!q||norm(r[0]).includes(q)||norm(r[1]).includes(q)))
    .sort((a,b)=>(+salOf(b)||0)-(+salOf(a)||0))}

function echanges(){
  if(!CONNECTED)return`<div class="card empty">Chargement…</div>`;
  const mine=OWNER?TEAMS:TEAMS.filter(t=>t.owner_id===ME);
  let h="";
  if(!mine.length){
    h+=`<div class="card"><div class="head"><b>Faire un échange</b></div><p class="note">Aucune équipe n’est associée à votre compte. Réclamez la vôtre dans l’onglet Équipes.</p></div>`;
  }else{
    if(!TR.team||!mine.find(t=>t.id===TR.team))TR.team=mine[0].id;
    const t=TEAMS.find(x=>x.id===TR.team);
    h+=`<div class="card"><div class="head"><b>Faire un échange</b>${OWNER&&mine.length>1?`<select data-a="pickTeam" aria-label="Équipe">${mine.map(x=>`<option value="${esc(x.id)}" ${x.id===t.id?"selected":""}>${esc(x.name)}</option>`).join("")}</select>`:`<span>${esc(t.name)}</span>`}</div>${summary(t)}`;
    if((t.trades||0)>=MAXT)h+=`<p class="note over">Cette équipe a utilisé ses ${MAXT} échanges permis.</p>`;
    else{
      h+=`<div class="step"><b>1. Joueur qui quitte l’équipe</b></div>`;
      h+=["F","D","G"].map(k=>{const ps=t.players.filter(p=>p.pos===k&&!p.res).sort((a,b)=>pScore(b)-pScore(a));
        return`<div class="grp sm"><span>${GRP[k]}</span></div><div class="pick">${ps.map(p=>`<label class="opt ${TR.out===p.id?"on":""}"><input type="radio" name="out" value="${esc(p.id)}" data-a="out" ${TR.out===p.id?"checked":""}><span>${esc(p.name)}</span><small>${money(p.sal)} · ${pScore(p)} pts</small></label>`).join("")}</div>`}).join("");
      const out=t.players.find(p=>p.id===TR.out&&!p.res);
      if(out){
        const room=POOL.cap-payroll(t)+(out.sal||0);
        h+=`<div class="step"><b>2. Joueur disponible (${GRP[out.pos].toLowerCase()})</b><span class="sub2">Espace salarial disponible pour le remplaçant : ${money(room)}</span></div>
        <div class="row"><input id="q" type="search" placeholder="Rechercher un joueur ou une équipe (ex. MTL)" value="${esc(TR.q)}" aria-label="Rechercher un joueur"></div><div id="avail">${availList(out,room)}</div>`;
        if(TR.inn){const r=TR.inn,sal=+salOf(r)||0;h+=`<div class="confirm"><p><b>3. Confirmer</b> : <span class="o">${esc(out.name)}</span> quitte ${esc(t.name)} et <span class="i">${esc(r[0])}</span> (${esc(r[1])}, ${money(sal)}) arrive. Masse salariale après l’échange : <b>${money(payroll(t)-(out.sal||0)+sal)}</b>. Échange ${(t.trades||0)+1} sur ${MAXT}.</p><p class="note" style="padding:0">${esc(out.name)} deviendra inactif : ses points restent au total de l’équipe mais n’augmentent plus. ${esc(r[0])} commence à 0 point.</p><div class="tools" style="padding:8px 0 0"><button class="btn" data-a="doTrade" ${TR.busy?"disabled":""}>Confirmer l’échange</button><button class="btn ghost" data-a="cancelIn">Annuler</button></div></div>`}
      }
    }
    h+=`</div>`;
  }
  h+=tradeLog();
  return h}

function availList(out,room){
  if(!(NHL.list||[]).length)return`<p class="note">La liste des joueurs de la LNH n’est pas encore chargée.</p>`;
  const rows=available(out.pos);
  if(!rows.length)return`<p class="note">Aucun joueur disponible ne correspond.</p>`;
  return`<div class="scroll"><table><tr><th>Joueur</th><th>Équipe</th><th>Salaire</th><th></th></tr>${rows.slice(0,150).map(r=>{const sv=salOf(r),sal=+sv||0,unk=sv==="?",ok=!unk&&sal<=room;
    const fix=OWNER?`<span class="salfix"><input type="number" min="0" step="0.05" placeholder="M$" aria-label="Salaire de ${esc(r[0])} en M$" data-k="${esc(norm(r[0])+"|"+r[2])}"><button class="btn ghost sm" data-a="setSal">${unk?"Fixer":"Corriger"}</button></span>`:"";
    return`<tr class="${TR.inn&&TR.inn[0]===r[0]&&TR.inn[1]===r[1]?"sel":""}"><td>${esc(r[0])}${r[4]==="IR"?'<span class="inl">Blessé</span>':""}</td><td>${esc(r[1])}</td><td class="${ok?"":"over"}">${unk?"inconnu":money(sal)}</td><td>${ok?`<button class="btn sm" data-a="pickIn" data-n="${esc(r[0])}" data-tm="${esc(r[1])}">Choisir</button>`:`<span class="sub2">${unk?"salaire inconnu":"dépasse le plafond"}</span>`}${unk||OWNER?fix:""}</td></tr>`}).join("")}</table></div>${rows.length>150?`<p class="note">${rows.length-150} autres joueurs : précisez la recherche.</p>`:""}`}

function tradeLog(){
  const ev=[];TEAMS.forEach(t=>t.players.forEach(p=>{if(p.since)ev.push([p.since,t.name,"arrive",p.name]);if(p.until)ev.push([p.until,t.name,"part",p.name])}));
  ev.sort((a,b)=>b[0].localeCompare(a[0]));
  return`<div class="card"><div class="head"><b>Historique des échanges</b></div>${ev.length?`<ul class="rules">${ev.slice(0,40).map(e=>`<li><span>${fdate(e[0])} · ${esc(e[1])}</span><b class="${e[2]==="part"?"o":"i"}">${e[2]==="part"?"Part : ":"Arrive : "}${esc(e[3])}</b></li>`).join("")}</ul>`:`<p class="note">Aucun échange fait depuis le site pour l’instant.</p>`}</div>`}

function regles(){
  return`<div class="card"><div class="head"><b>Barème de pointage</b></div><ul class="rules">${RULES.map(r=>`<li><span>${r[0]}</span><b>${r[1]} pt${r[1]>1?"s":""}</b></li>`).join("")}</ul></div>
  <div class="card"><div class="head"><b>Contraintes</b></div><ul class="rules"><li><span>Saison régulière de la LNH seulement</span><b></b></li><li><span>Formation</span><b>14 A · 7 D · 2 G</b></li><li><span>Échanges par année et par participant</span><b>${MAXT}</b></li><li><span>Un échange se fait à la même position, sous le plafond salarial</span><b></b></li><li><span>Plafond salarial</span><b>${money(POOL.cap)}</b></li></ul>
  ${OWNER?`<div class="cap"><label for="cap">Plafond salarial (M$)</label><input id="cap" type="number" min="0" step="0.5" value="${POOL.cap/1e6}" data-a="cap"></div>`:""}</div>
  <div class="card"><div class="head"><b>Données</b></div><div class="tools"><button class="btn ghost" data-a="export">Télécharger une sauvegarde</button></div>
  <p class="note">Statistiques au ${esc(POOL.updated||"—")} (source : LNH, mise à jour automatique plusieurs fois par nuit). Liste des joueurs de la LNH : ${esc(NHL.updated||"—")} (${esc(NHL.source||"")}).</p></div>`}

// ---------- Connexion ----------
function gate(){
  let h=`<div class="card login"><div class="head"><b>${{login:"Connexion",signup:"Première connexion",forgot:"Mot de passe oublié",recover:"Nouveau mot de passe",sent:"Vérifiez vos courriels"}[MODE]||"Connexion"}</b></div>`;
  const dis=AUTHBUSY?"disabled":"";
  if(LOADERR)h+=`<p class="note">${esc(LOADERR)}</p>`;
  else if(MODE==="signup")h+=`<p class="lead">Créez votre compte et votre mot de passe.</p><form data-f="signup" class="lf"><label>Votre nom<input id="nm" autocomplete="name" required maxlength="60"></label><label>Courriel<input type="email" id="em" autocomplete="email" required></label><label>Mot de passe<input type="password" id="pw1" autocomplete="new-password" minlength="6" required></label><label>Confirmer le mot de passe<input type="password" id="pw2" autocomplete="new-password" minlength="6" required></label><button class="btn" type="submit" ${dis}>Créer mon compte</button></form><p class="note">Au moins 6 caractères. Déjà un compte ? <button class="linkbtn" data-a="mode" data-m="login">Se connecter</button></p>`;
  else if(MODE==="forgot")h+=`<p class="lead">Entrez votre courriel : vous recevrez un lien pour choisir un nouveau mot de passe.</p><form data-f="forgot" class="lf"><label>Courriel<input type="email" id="em" autocomplete="email" required></label><button class="btn" type="submit" ${dis}>Envoyer le lien</button></form><p class="note"><button class="linkbtn" data-a="mode" data-m="login">Retour à la connexion</button></p>`;
  else if(MODE==="recover")h+=`<p class="lead">Choisissez votre nouveau mot de passe.</p><form data-f="recover" class="lf"><label>Nouveau mot de passe<input type="password" id="pw1" autocomplete="new-password" minlength="6" required></label><label>Confirmer le mot de passe<input type="password" id="pw2" autocomplete="new-password" minlength="6" required></label><button class="btn" type="submit" ${dis}>Enregistrer</button></form>`;
  else if(MODE==="sent")h+=`<p class="lead">${esc(AUTHMSG)}</p><p class="note"><button class="linkbtn" data-a="mode" data-m="login">Retour à la connexion</button></p>`;
  else h+=`<form data-f="login" class="lf"><label>Courriel<input type="email" id="em" autocomplete="email" required></label><label>Mot de passe<input type="password" id="pw1" autocomplete="current-password" required></label><button class="btn" type="submit" ${dis}>Se connecter</button></form><p class="note"><button class="linkbtn" data-a="mode" data-m="forgot">Mot de passe oublié ?</button></p><p class="note">Première visite ? <button class="linkbtn" data-a="mode" data-m="signup">Créer mon compte</button></p>`;
  h+=`<p class="lerr" id="lerr" role="alert">${MODE!=="sent"?esc(AUTHMSG):""}</p></div>`;
  return h}

function render(){
  document.title=POOL.name||"POGO Hockey League";$("poolName").textContent=POOL.name||"POGO Hockey League";
  $("sub").textContent="Saison régulière LNH · plafond "+money(POOL.cap)+" · "+TEAMS.length+" équipes"+(POOL.updated?" · statistiques au "+POOL.updated:"");
  document.querySelectorAll("#nav button").forEach(b=>{if(b.dataset.v===view)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
  const g=!ME||MODE==="recover";
  $("nav").hidden=g;$("who").hidden=g;document.body.classList.toggle("gated",g);
  if(g){$("msg").innerHTML="";$("main").innerHTML=`<div class="lpage"><img class="biglogo" alt="Logo de la POGO Hockey League" src="logo.png"><h1 class="ltitle">${esc(POOL.name||"POGO Hockey League")}</h1><p class="lsub">Espace des membres</p>${gate()}</div>`;
    const f=document.querySelector(".lf input");if(f&&!document.activeElement.closest?.(".lf"))f.focus();return}
  who();
  const f=document.activeElement&&document.activeElement.id==="q";
  $("main").innerHTML=({classement,equipes,echanges,regles})[view]();
  if(f&&$("q")){$("q").focus();const v=$("q").value;$("q").setSelectionRange(v.length,v.length)}}

// ---------- Données ----------
async function getJSON(path){const r=await fetch(path+(path.includes("?")?"&":"?")+"v="+Date.now());if(!r.ok)throw new Error(path+" "+r.status);return r.json()}
async function loadStatic(){
  try{
    const [nhl,state,pid,idx]=await Promise.all([getJSON("data/nhl.json"),getJSON("data/state.json"),getJSON("data/pid.json"),getJSON("data/games/index.json")]);
    NHL=nhl;POOL.updated=state.updated||"";PID=pid;
    const months=await Promise.all((idx.months||[]).map(m=>getJSON(`data/games/${m}.json`).catch(()=>({rows:[]}))));
    const R={};for(const m of months)for(const r of m.rows||[]){(R[r[2]]??=[]).push([r[0],r[1],r[2],...r.slice(3)])}
    ROWS=R;
    const N={},A={},amb=new Set();
    for(const [id,[name,pos]] of Object.entries(PID)){if(!name)continue;N[norm(name)+"|"+pos]=id;const a=alt(name,pos);if(A[a]&&A[a]!==id)amb.add(a);A[a]=id}
    amb.forEach(a=>delete A[a]);NAMEIDX=N;ALTIDX=A;
  }catch(e){console.warn(e)}
  computeStats();render()}
async function loadDb(){
  const [s,t,a,sal]=await Promise.all([SB.from("settings").select("*").eq("id",1).maybeSingle(),SB.from("teams").select("*"),SB.from("admins").select("user_id").eq("user_id",ME),SB.from("salaries").select("*")]);
  if(t.error)throw t.error;
  if(s.data)POOL={...POOL,name:s.data.name,cap:+s.data.cap};
  TEAMS=(t.data||[]).map(x=>({...x,players:Array.isArray(x.players)?x.players:[]}));
  OWNER=!!(a.data&&a.data.length);
  SAL={};(sal.data||[]).forEach(r=>SAL[r.k]=+r.sal);
  CONNECTED=true;computeStats();render()}
async function loadTeams(){const t=await SB.from("teams").select("*");if(!t.error){TEAMS=(t.data||[]).map(x=>({...x,players:Array.isArray(x.players)?x.players:[]}));computeStats();render()}}

let chan=null;
async function onSession(session){
  SESSION=session;const u=session&&session.user;
  ME=u?u.id:null;MYNAME=u?((u.user_metadata&&u.user_metadata.name)||u.email):"";
  if(!ME){OWNER=false;CONNECTED=false;TEAMS=[];if(chan){SB.removeChannel(chan);chan=null}render();return}
  try{await loadDb()}catch(e){say("Impossible de charger les équipes : "+errText(e))}
  if(!chan)chan=SB.channel("teams").on("postgres_changes",{event:"*",schema:"public",table:"teams"},()=>loadTeams()).subscribe()}

async function doTrade(){
  const t=TEAMS.find(x=>x.id===TR.team);if(!t||!canManage(t))return;
  const out=t.players.find(p=>p.id===TR.out&&!p.res),r=TR.inn;if(!out||!r)return;
  const sal=+salOf(r)||0;
  if(payroll(t)-(out.sal||0)+sal>POOL.cap){say("Cet échange dépasserait le plafond salarial.");return}
  TR.busy=true;render();
  const {error}=await SB.rpc("do_trade",{p_team:t.id,p_out:out.id,p_name:r[0],p_pos:r[2],p_sal:sal,p_nhl:r[1],p_key:norm(r[0])+"|"+r[2],p_pid:r[5]||null});
  TR.busy=false;
  if(error)say("L’échange n’a pas été enregistré : "+errText(error));
  else{say("Échange confirmé : "+r[0]+" remplace "+out.name+" chez "+t.name+".",true);TR.out=null;TR.inn=null;TR.q="";await loadTeams()}
  render()}

// ---------- Événements ----------
document.addEventListener("click",async e=>{
  const n=e.target.closest("#nav button");if(n)return go(n.dataset.v);
  const b=e.target.closest("button[data-a]");if(!b)return;
  const a=b.dataset.a;
  if(a==="mode"){MODE=b.dataset.m;AUTHMSG="";render();return}
  if(a==="logout"){await SB.auth.signOut();MODE="login";AUTHMSG="";TR={team:null,out:null,inn:null,q:"",busy:false};return}
  if(a==="goTrade"){const mt=myTeam();if(mt)TR.team=mt.id;return go("echanges")}
  if(a==="tradeFor"){TR.team=b.dataset.t;TR.out=null;TR.inn=null;return go("echanges")}
  if(a==="pickIn"){TR.inn=(NHL.list||[]).find(r=>r[0]===b.dataset.n&&r[1]===b.dataset.tm)||null;render();const c=document.querySelector(".confirm");if(c)c.scrollIntoView({block:"center",behavior:"smooth"});return}
  if(a==="cancelIn"){TR.inn=null;render();return}
  if(a==="doTrade"){doTrade();return}
  if(a==="claim"||a==="release"){PEND={a,t:b.dataset.t};render();return}
  if(a==="cancelPend"){PEND=null;render();return}
  if(a==="okPend"&&PEND){const k=PEND.a,t=PEND.t;PEND=null;
    const {error}=await SB.rpc(k==="claim"?"claim_team":"release_team",{p_team:t});
    if(error)say(errText(error));else say(k==="claim"?"Votre compte gère maintenant cette équipe.":"Le lien a été retiré.",true);
    await loadTeams();return}
  if(a==="setSal"&&OWNER){const inp=b.parentElement.querySelector("input"),v=parseFloat(inp.value);
    if(!(v>=0)){say("Entrez un salaire en millions (ex. 0.95).");return}
    const {error}=await SB.from("salaries").upsert({k:inp.dataset.k,sal:Math.round(v*1e6)});
    if(error)say(errText(error));else{SAL[inp.dataset.k]=Math.round(v*1e6);say("Salaire enregistré.",true);render()}return}
  if(a==="export"){const data=JSON.stringify({ligue:POOL,equipes:TEAMS,stats:STATS},null,1);
    const u=URL.createObjectURL(new Blob([data],{type:"application/json"}));const l=document.createElement("a");l.href=u;l.download="pogo-hockey.json";document.body.appendChild(l);l.click();l.remove();setTimeout(()=>URL.revokeObjectURL(u),2000);return}
});
document.addEventListener("change",async e=>{
  const el=e.target,a=el.dataset.a;
  if(a==="out"){TR.out=el.value;TR.inn=null;render();const s=$("q");if(s)s.scrollIntoView({block:"center",behavior:"smooth"});return}
  if(a==="pickTeam"){TR.team=el.value;TR.out=null;TR.inn=null;render();return}
  if(a==="cap"&&OWNER){const cap=Math.round((parseFloat(el.value)||104)*1e6);const {error}=await SB.from("settings").update({cap}).eq("id",1);
    if(error)say(errText(error));else{POOL.cap=cap;say("Plafond enregistré.",true);render()}return}
});
document.addEventListener("input",e=>{if(e.target.id==="q"){TR.q=e.target.value;const t=TEAMS.find(x=>x.id===TR.team),out=t&&t.players.find(p=>p.id===TR.out);if(out&&$("avail"))$("avail").innerHTML=availList(out,POOL.cap-payroll(t)+(out.sal||0))}});
document.addEventListener("submit",async e=>{const f=e.target.dataset.f;if(!f)return;e.preventDefault();
  const v=id=>($(id)?$(id).value:"");const btn=e.target.querySelector("button[type=submit]");
  const fail=m=>{AUTHBUSY=false;if(btn)btn.disabled=false;const x=$("lerr");if(x)x.textContent=m;else{AUTHMSG=m;render()}};
  AUTHBUSY=true;AUTHMSG="";if(btn)btn.disabled=true;const x0=$("lerr");if(x0)x0.textContent="";
  const here=location.origin+location.pathname;
  try{
    if(f==="login"){const {error}=await SB.auth.signInWithPassword({email:v("em").trim(),password:v("pw1")});
      if(error)return fail(/invalid/i.test(error.message)?"Courriel ou mot de passe incorrect.":/confirm/i.test(error.message)?"Confirmez d’abord votre adresse avec le lien reçu par courriel.":errText(error))}
    else if(f==="signup"){
      if(v("pw1").length<6)return fail("Le mot de passe doit avoir au moins 6 caractères.");
      if(v("pw1")!==v("pw2"))return fail("Les deux mots de passe ne sont pas identiques.");
      const {data,error}=await SB.auth.signUp({email:v("em").trim(),password:v("pw1"),options:{data:{name:v("nm").trim()},emailRedirectTo:here}});
      if(error)return fail(/registered|exists/i.test(error.message)?"Un compte existe déjà avec ce courriel. Connectez-vous ou utilisez « Mot de passe oublié ».":/signups? not allowed|disabled/i.test(error.message)?"Les inscriptions sont fermées. Demandez au commissaire de vous inviter.":errText(error));
      if(!data.session){MODE="sent";AUTHMSG="Compte créé ! Cliquez sur le lien reçu par courriel pour confirmer votre adresse, puis revenez vous connecter."}}
    else if(f==="forgot"){const {error}=await SB.auth.resetPasswordForEmail(v("em").trim(),{redirectTo:here});
      if(error)return fail(errText(error));MODE="sent";AUTHMSG="Si un compte existe pour cette adresse, un lien de réinitialisation vient d’être envoyé."}
    else if(f==="recover"){
      if(v("pw1").length<6)return fail("Le mot de passe doit avoir au moins 6 caractères.");
      if(v("pw1")!==v("pw2"))return fail("Les deux mots de passe ne sont pas identiques.");
      const {error}=await SB.auth.updateUser({password:v("pw1")});if(error)return fail(errText(error));
      MODE="login";say("Mot de passe modifié.",true)}
  }catch(x){return fail("Une erreur est survenue. Réessayez.")}
  AUTHBUSY=false;render()});
window.addEventListener("hashchange",()=>{const v=location.hash.slice(1);if(["classement","equipes","echanges","regles"].includes(v)&&v!==view){view=v;render()}});
window.addEventListener("focus",()=>{if(ME&&SB)loadTeams()});

render();
(async()=>{
  if(!window.supabase||!CFG.url||!CFG.anonKey||/COLLEZ/.test(CFG.url+CFG.anonKey)){LOADERR="Le site n’est pas encore configuré : il manque l’adresse et la clé Supabase dans config.js.";render();return}
  SB=window.supabase.createClient(CFG.url,CFG.anonKey);
  SB.auth.onAuthStateChange((ev,session)=>{
    if(ev==="PASSWORD_RECOVERY"){MODE="recover";AUTHMSG=""}
    setTimeout(()=>onSession(session),0)});
  loadStatic();
})();
