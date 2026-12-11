// Appli photo hors ligne : chaque photo et chaque fiche (nom, commentaire) entre dans une file locale
// (IndexedDB), envoyée dans Google Drive (OAuth, accès limité aux fichiers créés par l'appli) dès qu'il y a
// du réseau et une connexion Google valide. Rejouer une opération ne crée pas de doublon.
"use strict";
var CLIENT_ID="63174988227-q3m4k40n3d8pkvss40uobrorsdgi6i7g.apps.googleusercontent.com"; // identifiant OAuth public (Google Cloud > Identifiants > client Web)
var SCOPE="https://www.googleapis.com/auth/drive.file";
var ROOT_NAME="Photos d'objets",FOLDER="application/vnd.google-apps.folder";
var API="https://www.googleapis.com/drive/v3/files",UP="https://www.googleapis.com/upload/drive/v3/files";
function $(i){return document.getElementById(i);}
function st(t){$("st").textContent=t;}
function p2(x){return ("0"+x).slice(-2);}
function pad3(n){return ("00"+n).slice(-3);}
function clean(s){return String(s||"").replace(/[\\\/:*?"<>|]/g,"").trim().slice(0,60);}
function stamp(){var d=new Date();return "Salve "+p2(d.getDate())+"-"+p2(d.getMonth()+1)+"-"+d.getFullYear()+" "+p2(d.getHours())+"-"+p2(d.getMinutes());}
function load(k,def){try{return JSON.parse(localStorage.getItem(k))||def;}catch(e){return def;}}
function keep(k,v){localStorage.setItem(k,JSON.stringify(v));}

/* Réglage : nom du téléphone (il sépare ses dossiers de ceux des autres téléphones). */
var C=load("photoCfg",{dev:""});
function ready(){return !!C.dev;}
function showSetup(){$("cdev").value=C.dev;$("setup").hidden=false;$("main").hidden=true;}
$("save").onclick=function(){var dev=clean($("cdev").value);
 if(!dev){$("cst").textContent="Donne un nom à ce téléphone.";return;}
 C={dev:dev};keep("photoCfg",C);$("setup").hidden=true;$("main").hidden=false;pump();};
$("reglages").onclick=showSetup;

/* Connexion Google : flux OAuth par redirection (fiable dans une appli installée), jeton gardé jusqu'à expiration. */
var T=load("photoTok",{v:"",exp:0});
function tokenOk(){return !!T.v&&Date.now()<T.exp-60000;}
var authMsg="";
(function(){var h=new URLSearchParams(location.hash.slice(1));if(!h.get("state"))return;
 var ok=h.get("state")===sessionStorage.getItem("oauthState");sessionStorage.removeItem("oauthState");
 if(ok&&h.get("access_token")){T={v:h.get("access_token"),exp:Date.now()+(+h.get("expires_in")||3600)*1000};keep("photoTok",T);}
 else authMsg="Connexion Google refusée ("+(h.get("error")||"réponse invalide")+").";
 history.replaceState(null,"",location.pathname+location.search);})();
function login(){
 if(!CLIENT_ID){st("Appli pas encore reliée à Google (identifiant OAuth manquant).");return;}
 var state=Math.random().toString(36).slice(2)+Date.now().toString(36);sessionStorage.setItem("oauthState",state);
 location.href="https://accounts.google.com/o/oauth2/v2/auth?"+new URLSearchParams({client_id:CLIENT_ID,
  redirect_uri:new URL("./",location.href).href,response_type:"token",scope:SCOPE,include_granted_scopes:"true",state:state});}
$("login").onclick=login;

/* État courant : salve, n° d'objet, n° de photo dans l'objet. */
var S=load("photoState",null)||{sess:stamp(),n:1,k:0,label:"",com:""};
function save(){keep("photoState",S);}
function show(){$("sessname").textContent=S.sess;$("subj").textContent="F"+("00"+S.n).slice(-3);$("cnt").textContent=S.k;}

/* File d'envoi persistante. */
var db=null,Q=0;
function openDb(){return new Promise(function(ok,ko){var r=indexedDB.open("photos",1);
 r.onupgradeneeded=function(){r.result.createObjectStore("ops",{autoIncrement:true});};
 r.onsuccess=function(){ok(r.result);};r.onerror=function(){ko(r.error);};});}
function tx(mode,fn){return new Promise(function(ok,ko){var t=db.transaction("ops",mode),r=fn(t.objectStore("ops"));
 t.oncomplete=function(){ok(r.result);};t.onerror=function(){ko(t.error);};t.onabort=function(){ko(t.error);};});}
function add(op){return tx("readwrite",function(s){return s.add(op);});}
function del(key){return tx("readwrite",function(s){return s.delete(key);});}
function count(){return tx("readonly",function(s){return s.count();});}
function first(){return new Promise(function(ok,ko){var r=db.transaction("ops").objectStore("ops").openCursor();
 r.onsuccess=function(){var c=r.result;ok(c?{key:c.key,op:c.value}:null);};r.onerror=function(){ko(r.error);};});}
function refresh(){return count().then(function(c){Q=c;$("q").textContent=c;rafInfo();});}

/* Drive. Ids de dossiers mis en cache ; un 404 vide le cache (dossier supprimé à la main). */
var F=load("photoFolders",{});
function gapi(url,opt){opt=opt||{};opt.headers=Object.assign({Authorization:"Bearer "+T.v},opt.headers||{});
 var ctl=new AbortController(),to=setTimeout(function(){ctl.abort();},120000);opt.signal=ctl.signal;
 return fetch(url,opt).then(function(r){
  if(r.status===401){T={v:"",exp:0};keep("photoTok",T);throw new Error("connexion Google expirée");}
  if(r.status===404){F={};keep("photoFolders",F);}
  if(!r.ok)return r.text().then(function(t){throw new Error("Drive "+r.status+" "+t.slice(0,150));});
  return r.status===204?null:r.json();
 }).finally(function(){clearTimeout(to);});}
function esc(s){return s.replace(/\\/g,"\\\\").replace(/'/g,"\\'");}
function find(parent,cond,test){
 return gapi(API+"?"+new URLSearchParams({q:"'"+parent+"' in parents and trashed=false and "+cond,fields:"files(id,name)",pageSize:"100"}))
  .then(function(r){return r.files.filter(function(f){return test(f.name);})[0]||null;});}
function create(parent,name,mime,data){
 var meta={name:name,parents:[parent]};
 if(mime===FOLDER){meta.mimeType=FOLDER;return gapi(API+"?fields=id",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(meta)});}
 var b="fx"+Math.random().toString(36).slice(2);
 var body=new Blob(["--"+b+"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"+JSON.stringify(meta)+"\r\n--"+b+"\r\nContent-Type: "+mime+"\r\n\r\n",data,"\r\n--"+b+"--"]);
 return gapi(UP+"?uploadType=multipart&fields=id",{method:"POST",headers:{"Content-Type":"multipart/related; boundary="+b},body:body});}
function folder(key,parent,cond,test,name){if(F[key])return Promise.resolve(F[key]);
 return find(parent,cond+" and mimeType='"+FOLDER+"'",test).then(function(f){return f||create(parent,name,FOLDER);})
  .then(function(f){F[key]=f.id;keep("photoFolders",F);return f.id;});}
function subjectId(op){var sess=(clean(op.sess)||"Salve")+" · "+(clean(op.dev)||"téléphone"),code="F"+pad3(op.n);
 return folder("root","root","name='"+esc(ROOT_NAME)+"'",function(n){return n===ROOT_NAME;},ROOT_NAME)
  .then(function(r){return folder("s|"+sess,r,"name='"+esc(sess)+"'",function(n){return n===sess;},sess);})
  .then(function(s){return folder("o|"+s+"|"+code,s,"name contains '"+code+"'",function(n){return n.split(" ")[0]===code;},code);});}
function send(op){return subjectId(op).then(function(id){var code="F"+pad3(op.n);
 if(op.blob){var name=code+"_"+p2(op.k)+".jpg";
  return find(id,"name='"+name+"'",function(n){return n===name;}).then(function(f){if(!f)return create(id,name,"image/jpeg",op.blob);});}
 var label=clean(op.label),text=String(op.comment||"").trim().slice(0,5000);
 return gapi(API+"/"+id+"?fields=id",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:label?code+" "+label:code,description:text.slice(0,500)})})
  .then(function(){return find(id,"name='_commentaire.txt'",function(n){return n==="_commentaire.txt";});})
  .then(function(f){
   if(f&&!text)return gapi(API+"/"+f.id,{method:"DELETE"});
   if(f)return gapi(UP+"/"+f.id+"?uploadType=media&fields=id",{method:"PATCH",headers:{"Content-Type":"text/plain; charset=UTF-8"},body:text});
   if(text)return create(id,"_commentaire.txt","text/plain",text);});});}

var running=false,delay=5000,timer=null;
function pump(){if(running||!db||!ready())return;clearTimeout(timer);
 if(!navigator.onLine){$("login").hidden=true;st("Hors ligne : "+Q+" envoi(s) gardé(s) sur le téléphone.");return;}
 if(!tokenOk()){$("login").hidden=!Q;if(Q)st(authMsg||"Connecte-toi à Google pour envoyer les "+Q+" élément(s) en attente.");return;}
 $("login").hidden=true;running=true;
 first().then(function(it){
  if(!it){running=false;delay=5000;st(Q?"":"Tout est envoyé ✓");return refresh();}
  st("Envoi… ("+Q+" en attente)");
  return send(it.op).then(function(){return del(it.key);}).then(function(){delay=5000;running=false;return refresh();}).then(pump);
 }).catch(function(e){running=false;refresh();
  if(!tokenOk()){pump();return;}
  st("Envoi impossible ("+(e&&e.message||e)+"). Gardé sur le téléphone, nouvel essai dans "+Math.round(delay/1000)+" s.");
  timer=setTimeout(pump,delay);delay=Math.min(delay*2,60000);});}
window.addEventListener("online",function(){delay=5000;pump();});
window.addEventListener("offline",function(){st("Hors ligne : "+Q+" envoi(s) gardé(s) sur le téléphone.");});
document.addEventListener("visibilitychange",function(){if(!document.hidden){delay=5000;pump();}});

function enqueue(op){op.dev=C.dev;return add(op).then(refresh).then(pump)
 .catch(function(e){st("Photo NON enregistrée : "+(e&&e.message||e));});}

/* Photos : n° réservé à la prise, pour ne pas glisser dans l'objet suivant. */
function reserve(){var t={sess:S.sess,n:S.n,k:++S.k};save();show();return t;}
function finish(t,blob){if(!blob){st("Photo NON enregistrée (conversion impossible).");return;}
 if(t.n===S.n&&t.sess===S.sess){var i=document.createElement("img");i.src=URL.createObjectURL(blob);$("thumbs").appendChild(i);}
 t.blob=blob;enqueue(t);}
function toJpeg(src,w,h,q,cb){var k=Math.min(1,2000/Math.max(w,h)),c=document.createElement("canvas");
 c.width=Math.round(w*k);c.height=Math.round(h*k);c.getContext("2d").drawImage(src,0,0,c.width,c.height);c.toBlob(cb,"image/jpeg",q);}
function shrink(file,t){var img=new Image(),url=URL.createObjectURL(file);
 img.onload=function(){URL.revokeObjectURL(url);toJpeg(img,img.width,img.height,0.85,function(b){finish(t,b);});};
 img.onerror=function(){URL.revokeObjectURL(url);st("Image illisible : "+file.name);};
 img.src=url;}
function take(){var fs=[].slice.call(this.files);this.value="";fs.forEach(function(f){shrink(f,reserve());});}
$("file").onchange=take;$("gal").onchange=take;
$("shot").onclick=function(){$("file").click();};
$("gbtn").onclick=function(){$("gal").click();};

/* Nom et commentaire : mis en file à chaque modification. */
function meta(){S.label=$("label").value.trim();S.com=$("com").value.trim();save();
 enqueue({sess:S.sess,n:S.n,label:S.label,comment:S.com});}
function metaPending(){return $("label").value.trim()!==S.label||$("com").value.trim()!==S.com;}
$("label").onchange=meta;$("com").onchange=meta;
function clearObject(){$("label").value="";$("com").value="";$("thumbs").innerHTML="";}
function next(){if(metaPending())meta();S.n++;S.k=0;S.label="";S.com="";save();clearObject();show();st("Prêt pour l'objet suivant");rafInfo();}
$("next").onclick=next;
$("sess").onclick=function(){var n=prompt("Nom de la nouvelle salve :",stamp());if(n===null||!n.trim())return;
 if(metaPending())meta();S={sess:n.replace(/[\\\/:*?"<>|]/g,"").trim(),n:1,k:0,label:"",com:""};save();clearObject();show();st("Nouvelle salve : "+S.sess);};

/* Mode rafale : caméra dans la page, aucune sortie vers l'appli photo du téléphone. */
var stream=null,vd=$("v");
function rafInfo(){$("rafinfo").textContent=$("subj").textContent+" : "+S.k+" photo(s)"+(Q?" · "+Q+" en attente d'envoi":" · tout est envoyé");}
$("rafb").onclick=function(){$("raf").hidden=false;rafInfo();
 navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"},width:{ideal:3840},height:{ideal:2160}},audio:false})
  .then(function(s){stream=s;vd.srcObject=s;})
  .catch(function(e){$("rafinfo").textContent="Caméra indisponible ("+e.name+"). Utilise Ajouter depuis la galerie.";});};
$("rshot").onclick=function(){if(!vd.videoWidth)return;
 var t=reserve();toJpeg(vd,vd.videoWidth,vd.videoHeight,0.88,function(b){finish(t,b);});vd.style.opacity=0.2;setTimeout(function(){vd.style.opacity=1;},120);rafInfo();};
$("rnext").onclick=next;
$("rend").onclick=function(){if(stream)stream.getTracks().forEach(function(t){t.stop();});stream=null;vd.srcObject=null;$("raf").hidden=true;};

/* Démarrage. */
$("label").value=S.label;$("com").value=S.com;show();
if(ready())$("main").hidden=false;else showSetup();
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();
if("serviceWorker" in navigator)navigator.serviceWorker.register("sw.js");
openDb().then(function(d){db=d;return refresh();}).then(pump)
 .catch(function(e){$("warn").textContent="Stockage local indisponible ("+(e&&e.message||e)+") : les photos ne peuvent pas être gardées.";});
