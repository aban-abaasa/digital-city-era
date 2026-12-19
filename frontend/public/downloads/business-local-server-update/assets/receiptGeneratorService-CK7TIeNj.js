<<<<<<<< HEAD:frontend/public/downloads/business-local-server-update/assets/receiptGeneratorService-CK7TIeNj.js
import $ from"./jspdf.es.min-BlU0ObMj.js";import"./jspdf.plugin.autotable-C3NxY6Hi.js";import{Q as b}from"./browser-jDP0UaIQ.js";import{b as h,s as y}from"./index-B8uol_-6.js";import{i as C}from"./inventorySupabaseService--21IYmAj.js";import{g as v}from"./publicBusinessUrl-vtU9CiWM.js";import{g as S}from"./localBusinessSettingsService-CfV2AuOg.js";const x=(p,a=!0)=>p?.tax_included??a;function I(p=[],a=!0){const t=new Set((Array.isArray(p)?p:[]).map(n=>!!x(n,a)));return t.size>1?"Tax by product":(t.size?t.has(!0):a!==!1)?"Tax included":"Tax added"}function U(p=[],a=!0){return p.reduce((t,i)=>{const n=(Number(i.price??i.selling_price)||0)*(Number(i.quantity)||0),c=Math.max(0,Number(i.tax_rate??18))/100,e=x(i,a),o=c>0?e?n-n/(1+c):n*c:0;return t.subtotal+=e?n-o:n,t.tax+=o,t.total+=e?n:n+o,t},{subtotal:0,tax:0,total:0})}const u={name:"Your Supermarket",address:"",phone:"",email:"",website:"",motto:"Thank you for shopping with us.",logoUrl:null};let g=null;class P{constructor(){this._companyInfoPromise=null}async getCompanyInfo(a=null){return this._companyInfoPromise||(this._companyInfoPromise=(async()=>{try{if(h.localBusinessServer)return{...u,name:await S(),website:h.publicWebsiteUrl||"https://icanera.space"};const i=await C.getCurrentSupermarketId();if(!i)return u;const{data:n,error:c}=await y.from("supermarkets").select("*").eq("id",i).maybeSingle();if(c||!n?.name)return u;let e=null;if(n.pichin_business_profile_id){const{data:s}=await y.from("cmms_company_profiles").select("*").eq("pichin_business_profile_id",n.pichin_business_profile_id).maybeSingle();e=s}const o=e?.id?v(e.id):n.website_url||n.website||(n.pichin_business_profile_id?`https://icanera.space/store/${encodeURIComponent(n.pichin_business_profile_id)}`:"");return{name:n.name,address:e?.address||e?.location||n.address||"",phone:e?.contact_phone||e?.phone||n.phone||"",email:e?.contact_email||e?.email||n.support_email||n.email||"",website:o,motto:u.motto,logoUrl:n.logo_url||null}}catch(i){return console.error("Error loading supermarket branding for receipt:",i),u}})()),{...await this._companyInfoPromise,...a||{}}}formatCurrency(a){return new Intl.NumberFormat("en-UG",{style:"currency",currency:"UGX",minimumFractionDigits:0,maximumFractionDigits:0}).format(a)}formatDateTime(a){return new Date(a).toLocaleString("en-UG",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",timeZone:"Africa/Kampala"})}generateReceiptData(a){const t=(Array.isArray(a.items)?a.items:[]).map((n={})=>{const c=Number(n.quantity??n.qty??n.count??1)||1,e=Number(n.line_total??n.lineTotal??n.line_total_ugx??n.total??n.amount)||0,o=Number(n.price??n.selling_price??n.unit_price??n.unitPrice??n.price_ugx??n.product?.price??n.product?.selling_price??n.product?.unit_price)||(e?e/c:0);return{...n,name:n.name||n.product_name||n.item_name||n.product?.name||n.description||"Item details unavailable",quantity:c,price:o}});return{id:a.id||null,receiptNumber:a.saleNumber||`RCP-${Date.now()}`,transactionId:a.transactionId||null,websiteUrl:a.websiteUrl||a.companyInfo?.website||h.publicWebsiteUrl||window.location.origin,proofUrl:a.proofUrl??(a.id&&!a.pendingSync?`${window.location.origin}/invoice/${encodeURIComponent(a.id)}`:null),date:this.formatDateTime(a.createdAt||new Date),items:t,subtotal:a.subtotal||0,tax:a.tax||0,taxLabel:a.taxLabel||I(t,a.taxIncluded??!0),discount:a.discount||0,total:a.total||0,paymentMethod:a.paymentMethod||"cash",change:a.change||0,loyaltyPointsEarned:a.loyaltyPointsEarned||0,customer:a.customer,documentLabel:a.documentLabel||null,cashier:a.cashier||"System User",paymentStatus:a.paymentStatus||"paid",amountPaid:a.amountPaid??a.total??0,balanceDue:a.balanceDue||0,dueDate:a.dueDate||null,jobStatus:a.jobStatus||null,includeQr:a.includeQr===!0,companyInfo:a.companyInfo||null}}async generateSMSReceipt(a){const t=this.generateReceiptData(a),i=await this.getCompanyInfo(a.companyInfo),n=t.paymentStatus!=="paid",c=t.documentLabel?`${t.documentLabel} ${n?"Invoice":"Receipt"}`:n?"Invoice":"Receipt";let e=`🇺🇬 ${i.name}
========
import $ from"./jspdf.es.min-sWu8LpD8.js";import"./jspdf.plugin.autotable-C3NxY6Hi.js";import{Q as b}from"./browser-DTgYW9t5.js";import{b as h,s as y}from"./index-IdciPet0.js";import{i as C}from"./inventorySupabaseService-C3ZvpTma.js";import{g as v}from"./publicBusinessUrl-vtU9CiWM.js";import{g as S}from"./localBusinessSettingsService-CTFaJJfK.js";const x=(p,a=!0)=>p?.tax_included??a;function I(p=[],a=!0){const t=new Set((Array.isArray(p)?p:[]).map(n=>!!x(n,a)));return t.size>1?"Tax by product":(t.size?t.has(!0):a!==!1)?"Tax included":"Tax added"}function U(p=[],a=!0){return p.reduce((t,i)=>{const n=(Number(i.price??i.selling_price)||0)*(Number(i.quantity)||0),c=Math.max(0,Number(i.tax_rate??18))/100,e=x(i,a),o=c>0?e?n-n/(1+c):n*c:0;return t.subtotal+=e?n-o:n,t.tax+=o,t.total+=e?n:n+o,t},{subtotal:0,tax:0,total:0})}const u={name:"Your Supermarket",address:"",phone:"",email:"",website:"",motto:"Thank you for shopping with us.",logoUrl:null};let g=null;class P{constructor(){this._companyInfoPromise=null}async getCompanyInfo(a=null){return this._companyInfoPromise||(this._companyInfoPromise=(async()=>{try{if(h.localBusinessServer)return{...u,name:await S(),website:h.publicWebsiteUrl||"https://icanera.space"};const i=await C.getCurrentSupermarketId();if(!i)return u;const{data:n,error:c}=await y.from("supermarkets").select("*").eq("id",i).maybeSingle();if(c||!n?.name)return u;let e=null;if(n.pichin_business_profile_id){const{data:s}=await y.from("cmms_company_profiles").select("*").eq("pichin_business_profile_id",n.pichin_business_profile_id).maybeSingle();e=s}const o=e?.id?v(e.id):n.website_url||n.website||(n.pichin_business_profile_id?`https://icanera.space/store/${encodeURIComponent(n.pichin_business_profile_id)}`:"");return{name:n.name,address:e?.address||e?.location||n.address||"",phone:e?.contact_phone||e?.phone||n.phone||"",email:e?.contact_email||e?.email||n.support_email||n.email||"",website:o,motto:u.motto,logoUrl:n.logo_url||null}}catch(i){return console.error("Error loading supermarket branding for receipt:",i),u}})()),{...await this._companyInfoPromise,...a||{}}}formatCurrency(a){return new Intl.NumberFormat("en-UG",{style:"currency",currency:"UGX",minimumFractionDigits:0,maximumFractionDigits:0}).format(a)}formatDateTime(a){return new Date(a).toLocaleString("en-UG",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",timeZone:"Africa/Kampala"})}generateReceiptData(a){const t=(Array.isArray(a.items)?a.items:[]).map((n={})=>{const c=Number(n.quantity??n.qty??n.count??1)||1,e=Number(n.line_total??n.lineTotal??n.line_total_ugx??n.total??n.amount)||0,o=Number(n.price??n.selling_price??n.unit_price??n.unitPrice??n.price_ugx??n.product?.price??n.product?.selling_price??n.product?.unit_price)||(e?e/c:0);return{...n,name:n.name||n.product_name||n.item_name||n.product?.name||n.description||"Item details unavailable",quantity:c,price:o}});return{id:a.id||null,receiptNumber:a.saleNumber||`RCP-${Date.now()}`,transactionId:a.transactionId||null,websiteUrl:a.websiteUrl||a.companyInfo?.website||h.publicWebsiteUrl||window.location.origin,proofUrl:a.proofUrl??(a.id&&!a.pendingSync?`${window.location.origin}/invoice/${encodeURIComponent(a.id)}`:null),date:this.formatDateTime(a.createdAt||new Date),items:t,subtotal:a.subtotal||0,tax:a.tax||0,taxLabel:a.taxLabel||I(t,a.taxIncluded??!0),discount:a.discount||0,total:a.total||0,paymentMethod:a.paymentMethod||"cash",change:a.change||0,loyaltyPointsEarned:a.loyaltyPointsEarned||0,customer:a.customer,documentLabel:a.documentLabel||null,cashier:a.cashier||"System User",paymentStatus:a.paymentStatus||"paid",amountPaid:a.amountPaid??a.total??0,balanceDue:a.balanceDue||0,dueDate:a.dueDate||null,jobStatus:a.jobStatus||null,includeQr:a.includeQr===!0,companyInfo:a.companyInfo||null}}async generateSMSReceipt(a){const t=this.generateReceiptData(a),i=await this.getCompanyInfo(a.companyInfo),n=t.paymentStatus!=="paid",c=t.documentLabel?`${t.documentLabel} ${n?"Invoice":"Receipt"}`:n?"Invoice":"Receipt";let e=`🇺🇬 ${i.name}
>>>>>>>> origin/main:frontend/public/downloads/business-local-server-update/assets/receiptGeneratorService-BccShxOl.js
`;return e+=`📱 ${i.phone}
`,e+=`━━━━━━━━━━━━━━━━━━━━
`,e+=`🧾 ${c}: ${t.receiptNumber}
`,e+=`📅 ${t.date}
`,t.customer&&(e+=`👤 ${t.customer.label||"Customer"}: ${t.customer.firstName} ${t.customer.lastName}
`,t.customer.contactPerson&&(e+=`Contact: ${t.customer.contactPerson}
`),t.customer.address&&(e+=`Delivery: ${t.customer.address}
`)),e+=`━━━━━━━━━━━━━━━━━━━━
`,e+=`🛒 ITEMS:
`,t.items.forEach((o,s)=>{e+=`${s+1}. ${o.name}
`,e+=`   ${o.quantity}x ${this.formatCurrency(o.price)} = ${this.formatCurrency(o.quantity*o.price)}
`}),e+=`━━━━━━━━━━━━━━━━━━━━
`,e+=`💰 Subtotal: ${this.formatCurrency(t.subtotal)}
`,t.tax>0&&(e+=`📊 ${t.taxLabel}: ${this.formatCurrency(t.tax)}
`),t.discount>0&&(e+=`🎉 Loyalty Discount: -${this.formatCurrency(t.discount)}
`),e+=`💳 TOTAL: ${this.formatCurrency(t.total)}
`,e+=`💰 Payment: ${t.paymentMethod.toUpperCase()}
`,t.change>0&&(e+=`💵 Change: ${this.formatCurrency(t.change)}
`),n&&(e+=`━━━━━━━━━━━━━━━━━━━━
`,e+=`✅ Amount Paid: ${this.formatCurrency(t.amountPaid)}
`,e+=`⚠️ Balance Due: ${this.formatCurrency(t.balanceDue)}
`,t.dueDate&&(e+=`📆 Due: ${t.dueDate}
`)),t.loyaltyPointsEarned>0&&(e+=`⭐ Points Earned: ${t.loyaltyPointsEarned}
`),e+=`━━━━━━━━━━━━━━━━━━━━
`,e+=`🙏 Webale nyo! (Thank you!)
`,e+="Come back soon! 😊",e}async generateEmailReceipt(a){const t=this.generateReceiptData(a),i=await this.getCompanyInfo(a.companyInfo),n=t.includeQr?await b.toDataURL(t.websiteUrl||window.location.origin,{margin:1,width:240}):null,c=t.paymentStatus!=="paid",e=t.documentLabel?`${t.documentLabel} ${c?"Invoice":"Receipt"}`:c?"Invoice":"Receipt",o=c?` <span style="color:#b45309;">(${t.paymentStatus==="partial"?"PARTIALLY PAID":"UNPAID"})</span>`:"";return`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>${e} - ${t.receiptNumber}</title>
      <style>
        body { 
          font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; 
          max-width: 600px; 
          margin: 0 auto; 
          padding: 20px;
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          min-height: 100vh;
        }
        .receipt-container {
          background: white;
          border-radius: 15px;
          box-shadow: 0 20px 40px rgba(0,0,0,0.1);
          overflow: hidden;
        }
        .header { 
          background: linear-gradient(135deg, #ff6b6b, #ee5a24);
          color: white; 
          padding: 30px; 
          text-align: center;
        }
        .header h1 {
          margin: 0;
          font-size: 28px;
          font-weight: bold;
        }
        .header .logo {
          width: 64px;
          height: 64px;
          object-fit: cover;
          border-radius: 12px;
          margin: 0 auto 10px;
          display: block;
          box-shadow: 0 4px 10px rgba(0,0,0,0.2);
        }
        .header p { 
          margin: 5px 0; 
          opacity: 0.9;
        }
        .content { 
          padding: 30px; 
        }
        .receipt-info {
          background: #f8f9fa;
          padding: 20px;
          border-radius: 10px;
          margin-bottom: 20px;
          border-left: 5px solid #007bff;
        }
        .items-table { 
          width: 100%; 
          border-collapse: collapse; 
          margin: 20px 0;
          background: white;
          border-radius: 10px;
          overflow: hidden;
          box-shadow: 0 5px 15px rgba(0,0,0,0.1);
        }
        .items-table th { 
          background: linear-gradient(135deg, #667eea, #764ba2);
          color: white; 
          padding: 15px; 
          text-align: left;
          font-weight: 600;
        }
        .items-table td { 
          padding: 12px 15px; 
          border-bottom: 1px solid #eee;
        }
        .items-table tr:nth-child(even) {
          background: #f8f9fa;
        }
        .totals { 
          background: #f8f9fa;
          padding: 20px;
          border-radius: 10px;
          margin: 20px 0;
        }
        .totals .total-row { 
          display: flex; 
          justify-content: space-between; 
          margin: 8px 0;
          font-size: 16px;
        }
        .totals .final-total { 
          font-weight: bold; 
          font-size: 20px; 
          color: #28a745;
          border-top: 2px solid #dee2e6;
          padding-top: 10px;
          margin-top: 10px;
        }
        .footer { 
          text-align: center; 
          padding: 20px;
          background: linear-gradient(135deg, #667eea, #764ba2);
          color: white;
        }
        .loyalty-badge {
          background: linear-gradient(135deg, #ffd700, #ffed4e);
          color: #333;
          padding: 10px 20px;
          border-radius: 25px;
          display: inline-block;
          margin: 10px 0;
          font-weight: bold;
        }
        .balance-due-row {
          background: #fff3cd;
          border: 2px solid #ffc107;
          border-radius: 8px;
          padding: 12px 15px;
          margin-top: 10px;
        }
        .balance-due-row .total-row.final-total {
          color: #b45309;
        }
        .website-qr { margin: 8px auto 0; padding: 8px; max-width: 220px; text-align: center; border: 1px solid #c4a052; border-radius: 10px; background: #faf8f1; color: #312e81; }
        .website-qr img { width: 132px; height: 132px; background: #fff; padding: 6px; }
        @media print {
          @page { size: 80mm auto; margin: 0; }
          body { width: 72mm; max-width: 72mm; min-height: 0; margin: 0; padding: 2mm 4mm; background: #fff; }
          .receipt-container { border-radius: 0; box-shadow: none; }
          .header { padding: 3mm 1mm; background: #fff; color: #111; }
          .header h1 { font-size: 15px; }
          .header .logo { width: 12mm; height: 12mm; box-shadow: none; }
          .content { padding: 3mm 1mm; }
          .receipt-info { margin-bottom: 3mm; padding: 2mm; border: 0; background: #fff; }
          .receipt-info h2 { margin: 0 0 1mm; font-size: 12px; }
          .items-table { margin: 2mm 0; border-radius: 0; box-shadow: none; }
          .items-table th, .items-table td { padding: 1.5mm 1mm; }
          .totals { margin: 2mm 0; padding: 2mm; border-radius: 0; }
          .totals .total-row { margin: 1mm 0; font-size: 11px; }
          .totals .final-total { font-size: 14px; }
          .footer { padding: 2mm; background: #fff; color: #111; }
          .footer h3 { margin: 0; font-size: 12px; }
          .footer > p { margin: 1mm 0; font-size: 9px; }
          .website-qr { padding: 1mm; border: 0; background: #fff; }
          .website-qr img { width: 17mm; height: 17mm; padding: 0; }
        }
        .uganda-flag { font-size: 24px; }
        .emoji { font-size: 18px; }
      </style>
    </head>
    <body>
      <div class="receipt-container">
        <div class="header">
          ${i.logoUrl?`<img class="logo" src="${i.logoUrl}" alt="${i.name}" />`:""}
          <h1><span class="uganda-flag">🇺🇬</span> ${i.name}</h1>
          <p>${i.motto}</p>
          <p><span class="emoji">📍</span> ${i.address}</p>
          <p>${[i.phone&&`<span class="emoji">📱</span> ${i.phone}`,i.email&&`<span class="emoji">📧</span> ${i.email}`].filter(Boolean).join(" | ")}</p>
        </div>
        
        <div class="content">
          <div class="receipt-info">
            <h2><span class="emoji">🧾</span> ${e} Details${o}</h2>
            <p><strong>${e} #:</strong> ${t.receiptNumber}</p>
            <p><strong>Date:</strong> ${t.date}</p>
            <p><strong>Cashier:</strong> ${t.cashier}</p>
            ${t.customer?`<p><strong>${t.customer.label||"Customer"}:</strong> ${t.customer.firstName} ${t.customer.lastName}</p>${t.customer.contactPerson?`<p><strong>Contact:</strong> ${t.customer.contactPerson}</p>`:""}${t.customer.address?`<p><strong>Delivery:</strong> ${t.customer.address}</p>`:""}`:""}
          </div>
          <h3><span class="emoji">🛒</span> Items Purchased</h3>
          <table class="items-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Qty</th>
                <th>Price</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              ${t.items.map(r=>`
                <tr>
                  <td><strong>${r.name}</strong></td>
                  <td>${r.quantity}</td>
                  <td>${this.formatCurrency(r.price)}</td>
                  <td><strong>${this.formatCurrency(r.quantity*r.price)}</strong></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
          <div class="totals">
            <div class="total-row">
              <span><span class="emoji">💰</span> Subtotal:</span>
              <span>${this.formatCurrency(t.subtotal)}</span>
            </div>
            ${t.tax>0?`
            <div class="total-row">
              <span><span class="emoji">📊</span> ${t.taxLabel}:</span>
              <span>${this.formatCurrency(t.tax)}</span>
            </div>
            `:""}
            ${t.discount>0?`
            <div class="total-row">
              <span><span class="emoji">🎉</span> Loyalty Discount:</span>
              <span>-${this.formatCurrency(t.discount)}</span>
            </div>
            `:""}
            <div class="total-row final-total">
              <span><span class="emoji">💳</span> TOTAL:</span>
              <span>${this.formatCurrency(t.total)}</span>
            </div>
            <div class="total-row">
              <span><span class="emoji">💰</span> Payment Method:</span>
              <span>${t.paymentMethod.toUpperCase()}</span>
            </div>
            ${t.change>0?`
            <div class="total-row">
              <span><span class="emoji">💵</span> Change:</span>
              <span>${this.formatCurrency(t.change)}</span>
            </div>
            `:""}
          </div>
          ${c?`
          <div class="balance-due-row">
            <div class="total-row">
              <span><span class="emoji">✅</span> Amount Paid:</span>
              <span>${this.formatCurrency(t.amountPaid)}</span>
            </div>
            <div class="total-row final-total">
              <span><span class="emoji">⚠️</span> Balance Due:</span>
              <span>${this.formatCurrency(t.balanceDue)}</span>
            </div>
            ${t.dueDate?`
            <div class="total-row">
              <span><span class="emoji">📆</span> Due Date:</span>
              <span>${t.dueDate}</span>
            </div>
            `:""}
          </div>
          `:""}
          ${t.loyaltyPointsEarned>0?`
          <div class="loyalty-badge">
            <span class="emoji">⭐</span> You earned ${t.loyaltyPointsEarned} loyalty points!
          </div>
          `:""}
        </div>
        <div class="footer">
          <h3><span class="emoji">🙏</span> Webale nyo! (Thank you!)</h3>
          <p>We appreciate your business and look forward to serving you again!</p>
          ${i.website?`<p><strong>Visit us: ${i.website}</strong></p>`:""}
          ${n?`<div class="website-qr"><strong>Visit our public website</strong><br><img src="${n}" alt="Store website QR"><p>${t.websiteUrl||window.location.origin}</p></div>`:""}
          <p><span class="emoji">😊</span> Come back soon!</p>
        </div>
      </div>
    </body>
    </html>
    `}async generatePDFReceipt(a){const t=this.generateReceiptData(a),i=await this.getCompanyInfo(a.companyInfo),n=t.paymentStatus!=="paid",c=t.documentLabel?`${t.documentLabel} ${n?"Invoice":"Receipt"}`:n?"Invoice":"Receipt",e=new $({orientation:"portrait",unit:"mm",format:[80,200]});e.setFont("helvetica");let o=5;const s=80,r=5;e.setFillColor(49,46,129),e.rect(0,0,s,28,"F"),e.setFillColor(196,160,82),e.rect(0,28,s,1.2,"F");const f=i.logoUrl?.match(/^data:image\/(png|jpe?g|webp);base64,/i);if(f)try{const d=f[1].toUpperCase()==="JPG"?"JPEG":f[1].toUpperCase();e.addImage(i.logoUrl,d,(s-11)/2,o,11,11),o+=14}catch(l){console.warn("Could not add store logo to PDF receipt:",l)}e.setFontSize(11),e.setTextColor(255,253,248),e.text(i.name,s/2,o,{align:"center"}),o+=4,e.setFontSize(7),e.setTextColor(237,233,216),e.text(i.motto,s/2,o,{align:"center"}),o+=3,i.address&&(e.text(i.address,s/2,o,{align:"center"}),o+=3),i.phone&&(e.text(i.phone,s/2,o,{align:"center"}),o+=3),o=Math.max(o+2,32),e.setDrawColor(196,160,82),e.setLineWidth(.55),e.line(r,o,s-r,o),o+=4,e.setFontSize(11),e.setTextColor(49,46,129),e.text(c.toUpperCase(),s/2,o,{align:"center"}),o+=5,n&&(e.setFontSize(8),e.setTextColor(180,83,9),e.text(t.paymentStatus==="partial"?"(PARTIALLY PAID)":"(UNPAID)",s/2,o,{align:"center"}),o+=5),e.setFontSize(9),e.setTextColor(51,65,85),e.text(`${c}: ${t.receiptNumber}`,r,o),o+=4,e.text(`Date: ${t.date}`,r,o),o+=4,t.customer&&[`${t.customer.label||"Customer"}: ${t.customer.firstName} ${t.customer.lastName}`,t.customer.contactPerson?`Contact: ${t.customer.contactPerson}`:null,t.customer.address?`Delivery: ${t.customer.address}`:null].filter(Boolean).forEach(d=>{const m=e.splitTextToSize(d,s-r*2);e.text(m,r,o),o+=Math.max(4,m.length*3.5)}),e.text(`Cashier: ${t.cashier}`,r,o),o+=4,e.setDrawColor(196,160,82),e.line(r,o,s-r,o),o+=6,e.setFillColor(250,248,241),e.roundedRect(r,o-3,s-r*2,7,1.5,1.5,"F"),e.setTextColor(49,46,129),e.setFont("helvetica","bold"),e.setFontSize(8),e.text("ITEMS",r,o),o+=4,e.setFont("helvetica","normal"),t.items.forEach((l,d)=>{d%2===1&&(e.setFillColor(250,248,241),e.rect(r,o-2.5,s-r*2,9,"F")),e.setTextColor(49,46,129);const m=e.splitTextToSize(`${d+1}. ${l.name}`,s-r*2);e.text(m,r,o),o+=Math.max(3,m.length*3),o+=3;const w=this.formatCurrency(l.quantity*l.price);e.setTextColor(71,85,105),e.text(`   ${l.quantity} x ${this.formatCurrency(l.price)} = ${w}`,r+3,o),o+=5}),e.line(r,o,s-r,o),o+=4,e.setFontSize(9),e.text(`Subtotal: ${this.formatCurrency(t.subtotal)}`,r,o),o+=4,t.tax>0&&(e.text(`${t.taxLabel}: ${this.formatCurrency(t.tax)}`,r,o),o+=4),t.discount>0&&(e.text(`Loyalty Discount: -${this.formatCurrency(t.discount)}`,r,o),o+=4),e.setFillColor(49,46,129),e.roundedRect(r,o-5,s-r*2,12,1.5,1.5,"F"),e.setFontSize(11),e.setTextColor(255,253,248),e.text(`TOTAL: ${this.formatCurrency(t.total)}`,r,o),o+=11,e.setFontSize(9),e.setTextColor(51,65,85),e.text(`Payment: ${t.paymentMethod.toUpperCase()}`,r,o),o+=4,t.change>0&&(e.text(`Change: ${this.formatCurrency(t.change)}`,r,o),o+=4),n&&(o+=2,e.line(r,o,s-r,o),o+=5,e.text(`Amount Paid: ${this.formatCurrency(t.amountPaid)}`,r,o),o+=4,e.setFontSize(10),e.setTextColor(180,83,9),e.text(`Balance Due: ${this.formatCurrency(t.balanceDue)}`,r,o),e.setFontSize(9),e.setTextColor(51,65,85),o+=4,t.dueDate&&(e.text(`Due: ${t.dueDate}`,r,o),o+=4)),t.loyaltyPointsEarned>0&&(o+=2,e.text(`Points Earned: ${t.loyaltyPointsEarned}`,r,o),o+=6);try{if(t.includeQr){o+=2,e.setFillColor(250,248,241);const l=await b.toDataURL(t.websiteUrl||window.location.origin,{margin:1,width:200}),d=20;e.roundedRect(19,o-2,42,27,2,2,"F"),e.addImage(l,"PNG",(s-d)/2,o,d,d),o+=d+1,e.setFontSize(6),e.setTextColor(49,46,129),e.text("SCAN TO VISIT OUR STORE",s/2,o,{align:"center"}),o+=3}}catch(l){console.warn("Could not add QR code to PDF receipt:",l)}return o+=4,e.setDrawColor(196,160,82),e.setLineWidth(.45),e.line(r,o,s-r,o),o+=6,e.setFontSize(8),e.setTextColor(49,46,129),e.setFont("helvetica","bold"),e.text("Webale nyo! Thank you for your purchase.",s/2,o,{align:"center"}),o+=4,e.setFont("helvetica","normal"),e.setTextColor(100,116,139),e.text("We look forward to seeing you again.",s/2,o,{align:"center"}),o+=6,i.website&&e.text(i.website,s/2,o,{align:"center"}),e.internal.pageSize.setHeight(o+12),e}async sendSMSReceipt(a,t){const i=await this.generateSMSReceipt(t);return console.log("📱 Sending SMS to:",a),console.log("Message:",i),await new Promise(n=>setTimeout(n,1e3)),{success:!0,message:"SMS receipt sent successfully!",recipient:a,messageId:`SMS_${Date.now()}`}}async sendEmailReceipt(a,t){await this.generateEmailReceipt(t);const i=this.generateReceiptData(t),n=await this.getCompanyInfo(t.companyInfo),c=`Receipt ${i.receiptNumber} - ${n.name}`;return console.log("📧 Sending Email to:",a),console.log("Subject:",c),await new Promise(e=>setTimeout(e,1500)),{success:!0,message:"Email receipt sent successfully!",recipient:a,subject:c,messageId:`EMAIL_${Date.now()}`}}downloadPDFReceipt(a,t){return new Promise(async(i,n)=>{try{const c=await this.generatePDFReceipt(a),e=this.generateReceiptData(a),o=e.paymentStatus&&e.paymentStatus!=="paid",s=e.documentLabel?`${e.documentLabel} ${o?"Invoice":"Receipt"}`:o?"Invoice":"Receipt",r=t||`${s.replace(/\s+/g,"_")}_${e.receiptNumber}.pdf`;c.save(r),i({success:!0,message:"PDF receipt downloaded successfully!",filename:r})}catch(c){n({success:!1,message:"Failed to generate PDF receipt",error:c.message})}})}async printReceipt(a){if(g&&!g.closed)return{success:!0,message:"The receipt print dialog is already open."};const t=window.open("","_blank");if(!t)throw new Error("Allow pop-ups for this site to print the receipt.");g=t;let i=!1,n=!1,c=null,e=null;const o=()=>{n||(n=!0,c&&window.clearTimeout(c),e&&window.clearTimeout(e),t.removeEventListener("afterprint",o),g===t&&(g=null),t.closed||t.close())},s=()=>{if(!(i||n||t.closed)){i=!0;try{t.focus(),t.print()}catch(r){o(),console.error("Could not start receipt printing:",r)}}};try{const r=await this.generateEmailReceipt(a);return t.addEventListener("load",s,{once:!0}),t.addEventListener("afterprint",o,{once:!0}),c=window.setTimeout(s,3e3),e=window.setTimeout(o,12e4),t.document.open(),t.document.write(r),t.document.close(),t.document.readyState==="complete"&&window.setTimeout(s,0),{success:!0,message:"Print dialog opened successfully!"}}catch(r){throw o(),r}}}const E=new P;export{U as c,I as g,E as r};
