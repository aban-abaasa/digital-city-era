<<<<<<<< HEAD:frontend/public/downloads/business-local-server-update/assets/Employees-C9lVie4o.js
import{r,y as l,j as e}from"./index-B8uol_-6.js";import{a as i}from"./index-ngrFHoWO.js";import{a4 as C,a5 as E,aa as D,d as U,A as F,a6 as S,a7 as L}from"./index-CaP9zNjv.js";import{u as A}from"./useBackLayer-C3uO9aTL.js";import"./iconBase-Ckx__3og.js";const $=()=>{const[p,g]=r.useState([]),[b,y]=r.useState(!0),[o,v]=r.useState(""),[f,m]=r.useState(!1),[n,d]=r.useState(!1);A(f||n,()=>{m(!1),d(!1)});const[N,x]=r.useState(null),[s,t]=r.useState({username:"",email:"",password:"",firstName:"",lastName:"",phone:"",address:"",role:"cashier",salary:""});r.useEffect(()=>{c()},[]);const c=async()=>{try{const a=await i.get("/api/employees",{params:{limit:100}});g(a.data.employees)}catch{l.error("Failed to fetch employees")}finally{y(!1)}},j=async a=>{a.preventDefault();try{n?(await i.put(`/api/employees/${N._id}`,s),l.success("Employee updated successfully")):(await i.post("/api/employees",s),l.success("Employee created successfully")),c(),h()}catch(u){l.error(u.response?.data?.message||"Failed to save employee")}},w=async a=>{if(window.confirm("Are you sure you want to deactivate this employee?"))try{await i.delete(`/api/employees/${a}`),l.success("Employee deactivated successfully"),c()}catch{l.error("Failed to deactivate employee")}},h=()=>{t({username:"",email:"",password:"",firstName:"",lastName:"",phone:"",address:"",role:"cashier",salary:""}),m(!1),d(!1),x(null)},k=a=>{x(a),t({username:a.username,email:a.email,password:"",firstName:a.firstName,lastName:a.lastName,phone:a.phone,address:a.address,role:a.role,salary:a.salary.toString()}),d(!0)},I=p.filter(a=>(a.firstName?.toLowerCase()||"").includes(o.toLowerCase())||(a.lastName?.toLowerCase()||"").includes(o.toLowerCase())||(a.username?.toLowerCase()||"").includes(o.toLowerCase()));return b?e.jsx("div",{className:"flex items-center justify-center h-64",children:e.jsxs("div",{className:"text-center animate-fadeInUp",children:[e.jsxs("div",{className:"relative mb-8",children:[e.jsx("div",{className:"w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto"}),e.jsx("div",{className:"absolute inset-0 w-16 h-16 border-4 border-purple-500 border-r-transparent rounded-full animate-spin mx-auto",style:{animationDirection:"reverse",animationDuration:"1.5s"}}),e.jsx("div",{className:"absolute inset-2 w-12 h-12 border-4 border-pink-500 border-b-transparent rounded-full animate-spin mx-auto",style:{animationDuration:"2s"}})]}),e.jsx("h2",{className:"text-2xl font-bold text-gray-900 mb-3 animate-pulse",children:"👥 Loading Employees..."}),e.jsx("p",{className:"text-gray-600 text-lg animate-bounce",children:"Fetching employee data"}),e.jsxs("div",{className:"mt-6 flex justify-center space-x-2",children:[e.jsx("div",{className:"w-3 h-3 bg-blue-500 rounded-full animate-bounce",style:{animationDelay:"0ms"}}),e.jsx("div",{className:"w-3 h-3 bg-purple-500 rounded-full animate-bounce",style:{animationDelay:"150ms"}}),e.jsx("div",{className:"w-3 h-3 bg-pink-500 rounded-full animate-bounce",style:{animationDelay:"300ms"}})]})]})}):e.jsxs("div",{className:"space-y-6",children:[e.jsx("style",{dangerouslySetInnerHTML:{__html:`
========
import{r,y as l,j as e}from"./index-IdciPet0.js";import{a as i}from"./index-ngrFHoWO.js";import{a4 as C,a5 as E,aa as D,d as U,A as F,a6 as S,a7 as L}from"./index-BIxsg1ot.js";import{u as A}from"./useBackLayer-i0PWrnmL.js";import"./iconBase-Dz1Zj5B9.js";const $=()=>{const[p,g]=r.useState([]),[b,y]=r.useState(!0),[o,v]=r.useState(""),[f,m]=r.useState(!1),[n,d]=r.useState(!1);A(f||n,()=>{m(!1),d(!1)});const[N,x]=r.useState(null),[s,t]=r.useState({username:"",email:"",password:"",firstName:"",lastName:"",phone:"",address:"",role:"cashier",salary:""});r.useEffect(()=>{c()},[]);const c=async()=>{try{const a=await i.get("/api/employees",{params:{limit:100}});g(a.data.employees)}catch{l.error("Failed to fetch employees")}finally{y(!1)}},j=async a=>{a.preventDefault();try{n?(await i.put(`/api/employees/${N._id}`,s),l.success("Employee updated successfully")):(await i.post("/api/employees",s),l.success("Employee created successfully")),c(),h()}catch(u){l.error(u.response?.data?.message||"Failed to save employee")}},w=async a=>{if(window.confirm("Are you sure you want to deactivate this employee?"))try{await i.delete(`/api/employees/${a}`),l.success("Employee deactivated successfully"),c()}catch{l.error("Failed to deactivate employee")}},h=()=>{t({username:"",email:"",password:"",firstName:"",lastName:"",phone:"",address:"",role:"cashier",salary:""}),m(!1),d(!1),x(null)},k=a=>{x(a),t({username:a.username,email:a.email,password:"",firstName:a.firstName,lastName:a.lastName,phone:a.phone,address:a.address,role:a.role,salary:a.salary.toString()}),d(!0)},I=p.filter(a=>(a.firstName?.toLowerCase()||"").includes(o.toLowerCase())||(a.lastName?.toLowerCase()||"").includes(o.toLowerCase())||(a.username?.toLowerCase()||"").includes(o.toLowerCase()));return b?e.jsx("div",{className:"flex items-center justify-center h-64",children:e.jsxs("div",{className:"text-center animate-fadeInUp",children:[e.jsxs("div",{className:"relative mb-8",children:[e.jsx("div",{className:"w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto"}),e.jsx("div",{className:"absolute inset-0 w-16 h-16 border-4 border-purple-500 border-r-transparent rounded-full animate-spin mx-auto",style:{animationDirection:"reverse",animationDuration:"1.5s"}}),e.jsx("div",{className:"absolute inset-2 w-12 h-12 border-4 border-pink-500 border-b-transparent rounded-full animate-spin mx-auto",style:{animationDuration:"2s"}})]}),e.jsx("h2",{className:"text-2xl font-bold text-gray-900 mb-3 animate-pulse",children:"👥 Loading Employees..."}),e.jsx("p",{className:"text-gray-600 text-lg animate-bounce",children:"Fetching employee data"}),e.jsxs("div",{className:"mt-6 flex justify-center space-x-2",children:[e.jsx("div",{className:"w-3 h-3 bg-blue-500 rounded-full animate-bounce",style:{animationDelay:"0ms"}}),e.jsx("div",{className:"w-3 h-3 bg-purple-500 rounded-full animate-bounce",style:{animationDelay:"150ms"}}),e.jsx("div",{className:"w-3 h-3 bg-pink-500 rounded-full animate-bounce",style:{animationDelay:"300ms"}})]})]})}):e.jsxs("div",{className:"space-y-6",children:[e.jsx("style",{dangerouslySetInnerHTML:{__html:`
>>>>>>>> origin/main:frontend/public/downloads/business-local-server-update/assets/Employees-HcBfDwfc.js
          @keyframes fadeInUp {
            from {
              opacity: 0;
              transform: translateY(30px);
            }
            to {
              opacity: 1;
              transform: translateY(0);
            }
          }
          @keyframes slideInFromLeft {
            from {
              opacity: 0;
              transform: translateX(-50px);
            }
            to {
              opacity: 1;
              transform: translateX(0);
            }
          }
          @keyframes slideInFromRight {
            from {
              opacity: 0;
              transform: translateX(50px);
            }
            to {
              opacity: 1;
              transform: translateX(0);
            }
          }
          @keyframes float {
            0%, 100% {
              transform: translateY(0px);
            }
            50% {
              transform: translateY(-10px);
            }
          }
          @keyframes pulse {
            0%, 100% {
              transform: scale(1);
            }
            50% {
              transform: scale(1.05);
            }
          }
          @keyframes bounce {
            0%, 20%, 53%, 80%, 100% {
              transform: translate3d(0,0,0);
            }
            40%, 43% {
              transform: translate3d(0, -8px, 0);
            }
            70% {
              transform: translate3d(0, -4px, 0);
            }
            90% {
              transform: translate3d(0, -2px, 0);
            }
          }
          @keyframes wiggle {
            0%, 7% { transform: rotateZ(0); }
            15% { transform: rotateZ(-15deg); }
            20% { transform: rotateZ(10deg); }
            25% { transform: rotateZ(-10deg); }
            30% { transform: rotateZ(6deg); }
            35% { transform: rotateZ(-4deg); }
            40%, 100% { transform: rotateZ(0); }
          }
          @keyframes shimmer {
            0% {
              background-position: -200px 0;
            }
            100% {
              background-position: calc(200px + 100%) 0;
            }
          }
          .animate-fadeInUp {
            animation: fadeInUp 0.8s ease-out;
          }
          .animate-slideInFromLeft {
            animation: slideInFromLeft 0.8s ease-out;
          }
          .animate-slideInFromRight {
            animation: slideInFromRight 0.8s ease-out;
          }
          .animate-float {
            animation: float 3s ease-in-out infinite;
          }
          .animate-pulse-custom {
            animation: pulse 2s infinite;
          }
          .animate-bounce-custom {
            animation: bounce 1s infinite;
          }
          .animate-wiggle {
            animation: wiggle 1s ease-in-out;
          }
          .animate-wiggle:hover {
            animation: wiggle 0.5s ease-in-out;
          }
          .animate-shimmer {
            background: linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent);
            background-size: 200px 100%;
            animation: shimmer 2s infinite;
          }
          .glass-effect {
            background: rgba(255, 255, 255, 0.1);
            border: 1px solid rgba(255, 255, 255, 0.2);
          }
          @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
            .glass-effect {
              -webkit-backdrop-filter: blur(10px);
              backdrop-filter: blur(10px);
            }
          }
        `}}),e.jsxs("div",{className:"flex justify-between items-center animate-fadeInUp",children:[e.jsxs("div",{children:[e.jsx("h1",{className:"text-2xl font-bold text-gray-900 transform hover:scale-105 transition-all duration-300",children:"👥 Employees"}),e.jsx("p",{className:"mt-1 text-sm text-gray-500 animate-fadeInUp",style:{animationDelay:"0.2s"},children:"Manage employee accounts and roles"})]}),e.jsxs("button",{onClick:()=>m(!0),className:"inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 transform hover:scale-105 transition-all duration-300 animate-shimmer",children:[e.jsx(C,{className:"h-4 w-4 mr-2 animate-bounce-custom"}),"Add Employee"]})]}),e.jsx("div",{className:"bg-white shadow rounded-lg p-4 animate-slideInFromRight",style:{animationDelay:"0.3s"},children:e.jsxs("div",{className:"relative",children:[e.jsx("div",{className:"absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none",children:e.jsx(E,{className:"h-5 w-5 text-gray-400 animate-pulse"})}),e.jsx("input",{type:"text",placeholder:"Search employees...",value:o,onChange:a=>v(a.target.value),className:"block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-md leading-5 bg-white placeholder-gray-500 focus:outline-none focus:placeholder-gray-400 focus:ring-1 focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105"})]})}),e.jsx("div",{className:"bg-white shadow rounded-lg overflow-hidden animate-fadeInUp",style:{animationDelay:"0.4s"},children:e.jsx("div",{className:"overflow-x-auto",children:e.jsxs("table",{className:"min-w-full divide-y divide-gray-200",children:[e.jsx("thead",{className:"bg-gray-50",children:e.jsxs("tr",{children:[e.jsx("th",{className:"px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider",children:"Employee"}),e.jsx("th",{className:"px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider",children:"Contact"}),e.jsx("th",{className:"px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider",children:"Role"}),e.jsx("th",{className:"px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider",children:"Salary"}),e.jsx("th",{className:"px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider",children:"Status"}),e.jsx("th",{className:"px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider",children:"Actions"})]})}),e.jsx("tbody",{className:"bg-white divide-y divide-gray-200",children:I.map((a,u)=>e.jsxs("tr",{className:"hover:bg-gray-50 transition-all duration-300 transform hover:scale-105 animate-fadeInUp",style:{animationDelay:`${.5+u*.1}s`},children:[e.jsx("td",{className:"px-6 py-4 whitespace-nowrap",children:e.jsxs("div",{className:"flex items-center",children:[e.jsx("div",{className:"flex-shrink-0 h-10 w-10",children:e.jsx("div",{className:"h-10 w-10 bg-gradient-to-r from-blue-500 to-purple-500 rounded-full flex items-center justify-center transform hover:scale-110 transition-all duration-300 animate-pulse-custom",children:e.jsx(D,{className:"h-5 w-5 text-white"})})}),e.jsxs("div",{className:"ml-4",children:[e.jsxs("div",{className:"text-sm font-medium text-gray-900 transform hover:scale-105 transition-all duration-300",children:[a.firstName," ",a.lastName]}),e.jsxs("div",{className:"text-sm text-gray-500",children:["@",a.username]})]})]})}),e.jsxs("td",{className:"px-6 py-4 whitespace-nowrap",children:[e.jsxs("div",{className:"text-sm text-gray-900 flex items-center transform hover:scale-105 transition-all duration-300",children:[e.jsx(U,{className:"h-4 w-4 mr-1 animate-pulse"}),a.phone]}),e.jsxs("div",{className:"text-sm text-gray-500 flex items-center transform hover:scale-105 transition-all duration-300",children:[e.jsx(F,{className:"h-4 w-4 mr-1 animate-pulse"}),a.email]})]}),e.jsx("td",{className:"px-6 py-4 whitespace-nowrap",children:e.jsx("span",{className:`inline-flex px-2 py-1 text-xs font-semibold rounded-full transform hover:scale-110 transition-all duration-300 animate-bounce-custom ${a.role==="admin"?"bg-gradient-to-r from-red-100 to-red-200 text-red-800":a.role==="manager"?"bg-gradient-to-r from-blue-100 to-blue-200 text-blue-800":a.role==="stock_keeper"?"bg-gradient-to-r from-green-100 to-green-200 text-green-800":"bg-gradient-to-r from-gray-100 to-gray-200 text-gray-800"}`,children:a.role.replace("_"," ")})}),e.jsxs("td",{className:"px-6 py-4 whitespace-nowrap text-sm text-gray-900 transform hover:scale-105 transition-all duration-300",children:["💰 $",a.salary.toLocaleString()]}),e.jsx("td",{className:"px-6 py-4 whitespace-nowrap",children:e.jsx("span",{className:`inline-flex px-2 py-1 text-xs font-semibold rounded-full transform hover:scale-110 transition-all duration-300 animate-pulse-custom ${a.isActive?"bg-gradient-to-r from-green-100 to-green-200 text-green-800":"bg-gradient-to-r from-red-100 to-red-200 text-red-800"}`,children:a.isActive?"✅ Active":"❌ Inactive"})}),e.jsx("td",{className:"px-6 py-4 whitespace-nowrap text-right text-sm font-medium",children:e.jsxs("div",{className:"flex justify-end space-x-2",children:[e.jsx("button",{onClick:()=>k(a),className:"text-indigo-600 hover:text-indigo-900 transform hover:scale-125 transition-all duration-300 animate-wiggle",children:e.jsx(S,{className:"h-4 w-4"})}),e.jsx("button",{onClick:()=>w(a._id),className:"text-red-600 hover:text-red-900 transform hover:scale-125 transition-all duration-300 animate-wiggle",children:e.jsx(L,{className:"h-4 w-4"})})]})})]},a._id))})]})})}),(f||n)&&e.jsx("div",{className:"fixed inset-0 bg-gray-600 bg-opacity-50 overflow-y-auto h-full w-full z-50 animate-fadeInUp",children:e.jsx("div",{className:"relative top-20 mx-auto p-5 border w-11/12 md:w-1/2 shadow-lg rounded-md bg-white animate-slideInFromRight",children:e.jsxs("div",{className:"mt-3",children:[e.jsx("h3",{className:"text-lg font-medium text-gray-900 mb-4 transform hover:scale-105 transition-all duration-300 animate-fadeInUp",children:n?"✏️ Edit Employee":"➕ Add New Employee"}),e.jsxs("form",{onSubmit:j,className:"space-y-4",children:[e.jsxs("div",{className:"grid grid-cols-1 md:grid-cols-2 gap-4",children:[e.jsxs("div",{className:"animate-fadeInUp",style:{animationDelay:"0.1s"},children:[e.jsx("label",{className:"block text-sm font-medium text-gray-700 transform hover:scale-105 transition-all duration-300",children:"👤 Username"}),e.jsx("input",{type:"text",required:!0,value:s.username,onChange:a=>t({...s,username:a.target.value}),className:"mt-1 block w-full border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105"})]}),e.jsxs("div",{className:"animate-fadeInUp",style:{animationDelay:"0.2s"},children:[e.jsx("label",{className:"block text-sm font-medium text-gray-700 transform hover:scale-105 transition-all duration-300",children:"📧 Email"}),e.jsx("input",{type:"email",required:!0,value:s.email,onChange:a=>t({...s,email:a.target.value}),className:"mt-1 block w-full border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105"})]}),e.jsxs("div",{className:"animate-fadeInUp",style:{animationDelay:"0.3s"},children:[e.jsx("label",{className:"block text-sm font-medium text-gray-700 transform hover:scale-105 transition-all duration-300",children:"🔒 Password"}),e.jsx("input",{type:"password",required:!n,value:s.password,onChange:a=>t({...s,password:a.target.value}),className:"mt-1 block w-full border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105"})]}),e.jsxs("div",{className:"animate-fadeInUp",style:{animationDelay:"0.4s"},children:[e.jsx("label",{className:"block text-sm font-medium text-gray-700 transform hover:scale-105 transition-all duration-300",children:"👑 Role"}),e.jsxs("select",{required:!0,value:s.role,onChange:a=>t({...s,role:a.target.value}),className:"mt-1 block w-full border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105",children:[e.jsx("option",{value:"cashier",children:"💰 Cashier"}),e.jsx("option",{value:"stock_keeper",children:"📦 Stock Keeper"}),e.jsx("option",{value:"manager",children:"👑 Manager"}),e.jsx("option",{value:"admin",children:"🔧 Admin"})]})]}),e.jsxs("div",{className:"animate-fadeInUp",style:{animationDelay:"0.5s"},children:[e.jsx("label",{className:"block text-sm font-medium text-gray-700 transform hover:scale-105 transition-all duration-300",children:"👤 First Name"}),e.jsx("input",{type:"text",required:!0,value:s.firstName,onChange:a=>t({...s,firstName:a.target.value}),className:"mt-1 block w-full border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105"})]}),e.jsxs("div",{className:"animate-fadeInUp",style:{animationDelay:"0.6s"},children:[e.jsx("label",{className:"block text-sm font-medium text-gray-700 transform hover:scale-105 transition-all duration-300",children:"👤 Last Name"}),e.jsx("input",{type:"text",required:!0,value:s.lastName,onChange:a=>t({...s,lastName:a.target.value}),className:"mt-1 block w-full border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105"})]}),e.jsxs("div",{className:"animate-fadeInUp",style:{animationDelay:"0.7s"},children:[e.jsx("label",{className:"block text-sm font-medium text-gray-700 transform hover:scale-105 transition-all duration-300",children:"📱 Phone"}),e.jsx("input",{type:"tel",required:!0,value:s.phone,onChange:a=>t({...s,phone:a.target.value}),className:"mt-1 block w-full border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105"})]}),e.jsxs("div",{className:"animate-fadeInUp",style:{animationDelay:"0.8s"},children:[e.jsx("label",{className:"block text-sm font-medium text-gray-700 transform hover:scale-105 transition-all duration-300",children:"💰 Salary"}),e.jsx("input",{type:"number",required:!0,value:s.salary,onChange:a=>t({...s,salary:a.target.value}),className:"mt-1 block w-full border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105"})]})]}),e.jsxs("div",{className:"animate-fadeInUp",style:{animationDelay:"0.9s"},children:[e.jsx("label",{className:"block text-sm font-medium text-gray-700 transform hover:scale-105 transition-all duration-300",children:"🏠 Address"}),e.jsx("textarea",{required:!0,rows:3,value:s.address,onChange:a=>t({...s,address:a.target.value}),className:"mt-1 block w-full border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500 sm:text-sm transition-all duration-300 transform hover:scale-105 focus:scale-105"})]}),e.jsxs("div",{className:"flex justify-end space-x-3 pt-4 animate-fadeInUp",style:{animationDelay:"1s"},children:[e.jsx("button",{type:"button",onClick:h,className:"px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition-all duration-300 transform hover:scale-105",children:"❌ Cancel"}),e.jsxs("button",{type:"submit",className:"px-4 py-2 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition-all duration-300 transform hover:scale-105 animate-shimmer",children:[n?"✏️ Update":"➕ Create"," Employee"]})]})]})]})})})]})};export{$ as default};
