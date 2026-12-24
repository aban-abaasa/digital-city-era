import T from"./jspdf.es.min-B1zjthxj.js";import"./jspdf.plugin.autotable-C3NxY6Hi.js";import{Q as x}from"./browser-D_cYdNXl.js";import{b as w,s as $}from"./index-Hu1z6kV6.js";import{i as I}from"./inventorySupabaseService-aHVMJulV.js";import{g as P}from"./publicBusinessUrl-vtU9CiWM.js";import{g as R}from"./localBusinessSettingsService-DMivqgFS.js";const _=18,C=(g,o=!0)=>g?.tax_included??o,L=(g,{vatEnabled:o=!1,vatRate:e=_}={})=>{if(!o)return 0;const i=g?.tax_rate;return i==null||i===""?Math.max(0,Number(e)||0):Math.max(0,Number(i)||0)};function F(g=[],o=!0){const e=new Set((Array.isArray(g)?g:[]).map(a=>!!C(a,o)));return e.size>1?"Tax by product":(e.size?e.has(!0):o!==!1)?"Tax included":"Tax added"}function M(g=[],o=!0,e={}){return g.reduce((i,a)=>{const c=(Number(a.price??a.selling_price)||0)*(Number(a.quantity)||0),r=L(a,e)/100,l=C(a,o),m=r>0?l?c-c/(1+r):c*r:0;return i.subtotal+=l?c-m:c,i.tax+=m,i.total+=l?c:c+m,i},{subtotal:0,tax:0,total:0})}const h={name:"Your Supermarket",address:"",phone:"",email:"",website:"",motto:"Thank you for shopping with us.",logoUrl:null};let b=null;class z{constructor(){this._companyInfoPromise=null}async getCompanyInfo(o=null){return this._companyInfoPromise||(this._companyInfoPromise=(async()=>{try{if(w.localBusinessServer)return{...h,name:await R(),website:w.publicWebsiteUrl||"https://icanera.space"};const i=await I.getCurrentSupermarketId();if(!i)return h;const{data:a,error:c}=await $.from("supermarkets").select("*").eq("id",i).maybeSingle();if(c||!a?.name)return h;let r=null;if(a.pichin_business_profile_id){const{data:m}=await $.from("cmms_company_profiles").select("*").eq("pichin_business_profile_id",a.pichin_business_profile_id).maybeSingle();r=m}const l=r?.id?P(r.id):a.website_url||a.website||(a.pichin_business_profile_id?`https://icanera.space/store/${encodeURIComponent(a.pichin_business_profile_id)}`:"");return{name:a.name,address:r?.address||r?.location||a.address||"",phone:r?.contact_phone||r?.phone||a.phone||"",email:r?.contact_email||r?.email||a.support_email||a.email||"",website:l,motto:h.motto,logoUrl:a.logo_url||null}}catch(i){return console.error("Error loading supermarket branding for receipt:",i),h}})()),{...await this._companyInfoPromise,...o||{}}}formatCurrency(o){return new Intl.NumberFormat("en-UG",{style:"currency",currency:"UGX",minimumFractionDigits:0,maximumFractionDigits:0}).format(o)}formatDateTime(o){return new Date(o).toLocaleString("en-UG",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",timeZone:"Africa/Kampala"})}generateReceiptData(o){const e=(Array.isArray(o.items)?o.items:[]).map((a={})=>{const c=Number(a.quantity??a.qty??a.count??1)||1,r=Number(a.line_total??a.lineTotal??a.line_total_ugx??a.total??a.amount)||0,l=Number(a.price??a.selling_price??a.unit_price??a.unitPrice??a.price_ugx??a.product?.price??a.product?.selling_price??a.product?.unit_price)||(r?r/c:0);return{...a,name:a.name||a.product_name||a.item_name||a.product?.name||a.description||"Item details unavailable",quantity:c,price:l}});return{id:o.id||null,receiptNumber:o.saleNumber||`RCP-${Date.now()}`,transactionId:o.transactionId||null,websiteUrl:o.websiteUrl||o.companyInfo?.website||w.publicWebsiteUrl||window.location.origin,proofUrl:o.proofUrl??(o.id&&!o.pendingSync?`${window.location.origin}/invoice/${encodeURIComponent(o.id)}`:null),date:this.formatDateTime(o.createdAt||new Date),items:e,subtotal:o.subtotal||0,tax:o.vatEnabled===!0&&o.tax||0,taxLabel:o.taxLabel||F(e,o.taxIncluded??!0),discount:o.discount||0,total:o.total||0,paymentMethod:o.paymentMethod||"cash",change:o.change||0,loyaltyPointsEarned:o.loyaltyPointsEarned||0,customer:o.customer,documentLabel:o.documentLabel||null,cashier:o.cashier||"System User",paymentStatus:o.paymentStatus||"paid",amountPaid:o.amountPaid??o.total??0,balanceDue:o.balanceDue||0,dueDate:o.dueDate||null,jobStatus:o.jobStatus||null,includeQr:o.includeQr===!0,companyInfo:o.companyInfo||null}}async generateSMSReceipt(o){const e=this.generateReceiptData(o),i=await this.getCompanyInfo(o.companyInfo),a=e.paymentStatus!=="paid",c=e.documentLabel?`${e.documentLabel} ${a?"Invoice":"Receipt"}`:a?"Invoice":"Receipt";let r=`🇺🇬 ${i.name}
`;return r+=`📱 ${i.phone}
`,r+=`━━━━━━━━━━━━━━━━━━━━
`,r+=`🧾 ${c}: ${e.receiptNumber}
`,r+=`📅 ${e.date}
`,e.customer&&(r+=`👤 ${e.customer.label||"Customer"}: ${e.customer.firstName} ${e.customer.lastName}
`,e.customer.contactPerson&&(r+=`Contact: ${e.customer.contactPerson}
`),e.customer.address&&(r+=`Delivery: ${e.customer.address}
`)),r+=`━━━━━━━━━━━━━━━━━━━━
`,r+=`🛒 ITEMS:
`,e.items.forEach((l,m)=>{r+=`${m+1}. ${l.name}
`,r+=`   ${l.quantity}x ${this.formatCurrency(l.price)} = ${this.formatCurrency(l.quantity*l.price)}
`}),r+=`━━━━━━━━━━━━━━━━━━━━
`,r+=`💰 Subtotal: ${this.formatCurrency(e.subtotal)}
`,e.tax>0&&(r+=`📊 ${e.taxLabel}: ${this.formatCurrency(e.tax)}
`),e.discount>0&&(r+=`🎉 Loyalty Discount: -${this.formatCurrency(e.discount)}
`),r+=`💳 TOTAL: ${this.formatCurrency(e.total)}
`,r+=`💰 Payment: ${e.paymentMethod.toUpperCase()}
`,e.change>0&&(r+=`💵 Change: ${this.formatCurrency(e.change)}
`),a&&(r+=`━━━━━━━━━━━━━━━━━━━━
`,r+=`✅ Amount Paid: ${this.formatCurrency(e.amountPaid)}
`,r+=`⚠️ Balance Due: ${this.formatCurrency(e.balanceDue)}
`,e.dueDate&&(r+=`📆 Due: ${e.dueDate}
`)),e.loyaltyPointsEarned>0&&(r+=`⭐ Points Earned: ${e.loyaltyPointsEarned}
`),r+=`━━━━━━━━━━━━━━━━━━━━
`,r+=`🙏 Webale nyo! (Thank you!)
`,r+="Come back soon! 😊",r}async generateEmailReceipt(o){const e=this.generateReceiptData(o),i=await this.getCompanyInfo(o.companyInfo),a=e.includeQr?await x.toDataURL(e.websiteUrl||window.location.origin,{margin:1,width:240}):null,c=e.paymentStatus!=="paid",r=e.documentLabel?`${e.documentLabel} ${c?"Invoice":"Receipt"}`:c?"Invoice":"Receipt",l=c?` <span style="color:#b45309;">(${e.paymentStatus==="partial"?"PARTIALLY PAID":"UNPAID"})</span>`:"";return`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>${r} - ${e.receiptNumber}</title>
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
            <h2><span class="emoji">🧾</span> ${r} Details${l}</h2>
            <p><strong>${r} #:</strong> ${e.receiptNumber}</p>
            <p><strong>Date:</strong> ${e.date}</p>
            <p><strong>Cashier:</strong> ${e.cashier}</p>
            ${e.customer?`<p><strong>${e.customer.label||"Customer"}:</strong> ${e.customer.firstName} ${e.customer.lastName}</p>${e.customer.contactPerson?`<p><strong>Contact:</strong> ${e.customer.contactPerson}</p>`:""}${e.customer.address?`<p><strong>Delivery:</strong> ${e.customer.address}</p>`:""}`:""}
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
              ${e.items.map(t=>`
                <tr>
                  <td><strong>${t.name}</strong></td>
                  <td>${t.quantity}</td>
                  <td>${this.formatCurrency(t.price)}</td>
                  <td><strong>${this.formatCurrency(t.quantity*t.price)}</strong></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
          <div class="totals">
            <div class="total-row">
              <span><span class="emoji">💰</span> Subtotal:</span>
              <span>${this.formatCurrency(e.subtotal)}</span>
            </div>
            ${e.tax>0?`
            <div class="total-row">
              <span><span class="emoji">📊</span> ${e.taxLabel}:</span>
              <span>${this.formatCurrency(e.tax)}</span>
            </div>
            `:""}
            ${e.discount>0?`
            <div class="total-row">
              <span><span class="emoji">🎉</span> Loyalty Discount:</span>
              <span>-${this.formatCurrency(e.discount)}</span>
            </div>
            `:""}
            <div class="total-row final-total">
              <span><span class="emoji">💳</span> TOTAL:</span>
              <span>${this.formatCurrency(e.total)}</span>
            </div>
            <div class="total-row">
              <span><span class="emoji">💰</span> Payment Method:</span>
              <span>${e.paymentMethod.toUpperCase()}</span>
            </div>
            ${e.change>0?`
            <div class="total-row">
              <span><span class="emoji">💵</span> Change:</span>
              <span>${this.formatCurrency(e.change)}</span>
            </div>
            `:""}
          </div>
          ${c?`
          <div class="balance-due-row">
            <div class="total-row">
              <span><span class="emoji">✅</span> Amount Paid:</span>
              <span>${this.formatCurrency(e.amountPaid)}</span>
            </div>
            <div class="total-row final-total">
              <span><span class="emoji">⚠️</span> Balance Due:</span>
              <span>${this.formatCurrency(e.balanceDue)}</span>
            </div>
            ${e.dueDate?`
            <div class="total-row">
              <span><span class="emoji">📆</span> Due Date:</span>
              <span>${e.dueDate}</span>
            </div>
            `:""}
          </div>
          `:""}
          ${e.loyaltyPointsEarned>0?`
          <div class="loyalty-badge">
            <span class="emoji">⭐</span> You earned ${e.loyaltyPointsEarned} loyalty points!
          </div>
          `:""}
        </div>
        <div class="footer">
          <h3><span class="emoji">🙏</span> Webale nyo! (Thank you!)</h3>
          <p>We appreciate your business and look forward to serving you again!</p>
          ${i.website?`<p><strong>Visit us: ${i.website}</strong></p>`:""}
          ${a?`<div class="website-qr"><strong>Visit our public website</strong><br><img src="${a}" alt="Store website QR"><p>${e.websiteUrl||window.location.origin}</p></div>`:""}
          <p><span class="emoji">😊</span> Come back soon!</p>
        </div>
      </div>
    </body>
    </html>
    `}async generatePDFReceipt(o){const e=this.generateReceiptData(o),i=await this.getCompanyInfo(o.companyInfo),a=String(i.name||o.companyInfo?.name||h.name).trim(),c=e.includeQr||o.sharedFile===!0,r=/^https?:\/\//i.test(String(e.websiteUrl||""))?e.websiteUrl:"https://icanera.space",l=e.paymentStatus!=="paid",m=e.documentLabel?`${e.documentLabel} ${l?"Invoice":"Receipt"}`:l?"Invoice":"Receipt",t=new T({orientation:"portrait",unit:"mm",format:[80,200]});t.setFont("helvetica");let n=5;const d=80,s=5,S=36;t.setDrawColor(0,0,0),t.setLineWidth(.45);const y=i.logoUrl?.match(/^data:image\/(png|jpe?g|webp);base64,/i);if(y)try{const u=y[1].toUpperCase()==="JPG"?"JPEG":y[1].toUpperCase();t.addImage(i.logoUrl,u,(d-11)/2,n,11,11),n+=14}catch(p){console.warn("Could not add store logo to PDF receipt:",p)}if(t.setFontSize(11),t.setTextColor(0,0,0),t.text(a,d/2,n,{align:"center"}),n+=4,t.setFontSize(7),t.setTextColor(0,0,0),t.text(i.motto,d/2,n,{align:"center"}),n+=3,i.address&&(t.text(i.address,d/2,n,{align:"center"}),n+=3),i.phone&&(t.setFontSize(6.5),t.text("Tel: "+i.phone,d/2,n,{align:"center"}),n+=3),i.email){t.setFontSize(6.5);const p=t.splitTextToSize("Email: "+i.email,d-s*2);t.text(p,d/2,n,{align:"center"}),n+=Math.max(3,p.length*3)}n=Math.max(n+2,S+2),t.setDrawColor(0,0,0),t.setLineWidth(.55),t.line(s,n,d-s,n),n+=4,t.setFontSize(11),t.setTextColor(0,0,0),t.text(m.toUpperCase(),d/2,n,{align:"center"}),n+=5,l&&(t.setFontSize(8),t.setTextColor(0,0,0),t.text(e.paymentStatus==="partial"?"(PARTIALLY PAID)":"(UNPAID)",d/2,n,{align:"center"}),n+=5),t.setFontSize(9),t.setTextColor(0,0,0),t.text(`${m}: ${e.receiptNumber}`,s,n),n+=4,t.text(`Date: ${e.date}`,s,n),n+=4,e.customer&&[`${e.customer.label||"Customer"}: ${e.customer.firstName} ${e.customer.lastName}`,e.customer.contactPerson?`Contact: ${e.customer.contactPerson}`:null,e.customer.address?`Delivery: ${e.customer.address}`:null].filter(Boolean).forEach(u=>{const f=t.splitTextToSize(u,d-s*2);t.text(f,s,n),n+=Math.max(4,f.length*3.5)}),t.text(`Cashier: ${e.cashier}`,s,n),n+=4,t.setDrawColor(0,0,0),t.line(s,n,d-s,n),n+=6,t.roundedRect(s,n-3,d-s*2,7,1.5,1.5,"S"),t.setTextColor(0,0,0),t.setFont("helvetica","bold"),t.setFontSize(8),t.text("ITEMS",s,n),n+=4,t.setFont("helvetica","normal"),e.items.forEach((p,u)=>{t.setTextColor(0,0,0);const f=t.splitTextToSize(`${u+1}. ${p.name}`,d-s*2);t.text(f,s,n),n+=Math.max(3,f.length*3),n+=3;const v=this.formatCurrency(p.quantity*p.price);t.setTextColor(0,0,0),t.text(`   ${p.quantity} x ${this.formatCurrency(p.price)} = ${v}`,s+3,n),n+=5}),t.line(s,n,d-s,n),n+=4,t.setFontSize(9),t.text(`Subtotal: ${this.formatCurrency(e.subtotal)}`,s,n),n+=4,e.tax>0&&(t.text(`${e.taxLabel}: ${this.formatCurrency(e.tax)}`,s,n),n+=4),e.discount>0&&(t.text(`Loyalty Discount: -${this.formatCurrency(e.discount)}`,s,n),n+=4),t.roundedRect(s,n-5,d-s*2,12,1.5,1.5,"S"),t.setFontSize(11),t.setTextColor(0,0,0),t.text(`TOTAL: ${this.formatCurrency(e.total)}`,s,n),n+=11,t.setFontSize(9),t.setTextColor(0,0,0),t.text(`Payment: ${e.paymentMethod.toUpperCase()}`,s,n),n+=4,e.change>0&&(t.text(`Change: ${this.formatCurrency(e.change)}`,s,n),n+=4),l&&(n+=2,t.line(s,n,d-s,n),n+=5,t.text(`Amount Paid: ${this.formatCurrency(e.amountPaid)}`,s,n),n+=4,t.setFontSize(10),t.setTextColor(0,0,0),t.text(`Balance Due: ${this.formatCurrency(e.balanceDue)}`,s,n),t.setFontSize(9),t.setTextColor(0,0,0),n+=4,e.dueDate&&(t.text(`Due: ${e.dueDate}`,s,n),n+=4)),e.loyaltyPointsEarned>0&&(n+=2,t.text(`Points Earned: ${e.loyaltyPointsEarned}`,s,n),n+=6);try{if(c){n+=2;let p;try{p=await x.toDataURL(r,{margin:1,width:200})}catch(f){console.warn("Could not encode the store URL; using the default store QR:",f),p=await x.toDataURL("https://icanera.space",{margin:1,width:200})}const u=20;t.roundedRect(19,n-2,42,27,2,2,"S"),t.addImage(p,"PNG",(d-u)/2,n,u,u),n+=u+1,t.setFontSize(6),t.setTextColor(0,0,0),t.text("SCAN TO VISIT OUR STORE",d/2,n,{align:"center"}),n+=3}}catch(p){console.warn("Could not add QR code to PDF receipt:",p)}return n+=4,t.setDrawColor(0,0,0),t.setLineWidth(.45),t.line(s,n,d-s,n),n+=6,t.setFontSize(8),t.setTextColor(0,0,0),t.setFont("helvetica","bold"),t.text("Webale nyo! Thank you for your purchase.",d/2,n,{align:"center"}),n+=4,t.setFont("helvetica","normal"),t.setTextColor(0,0,0),t.text("We look forward to seeing you again.",d/2,n,{align:"center"}),n+=6,i.website&&t.text(i.website,d/2,n,{align:"center"}),t.internal.pageSize.setHeight(n+12),t}async sendSMSReceipt(o,e){const i=await this.generateSMSReceipt(e);return console.log("📱 Sending SMS to:",o),console.log("Message:",i),await new Promise(a=>setTimeout(a,1e3)),{success:!0,message:"SMS receipt sent successfully!",recipient:o,messageId:`SMS_${Date.now()}`}}async sendEmailReceipt(o,e){await this.generateEmailReceipt(e);const i=this.generateReceiptData(e),a=await this.getCompanyInfo(e.companyInfo),c=`Receipt ${i.receiptNumber} - ${a.name}`;return console.log("📧 Sending Email to:",o),console.log("Subject:",c),await new Promise(r=>setTimeout(r,1500)),{success:!0,message:"Email receipt sent successfully!",recipient:o,subject:c,messageId:`EMAIL_${Date.now()}`}}downloadPDFReceipt(o,e){return new Promise(async(i,a)=>{try{const c=await this.generatePDFReceipt(o),r=this.generateReceiptData(o),l=r.paymentStatus&&r.paymentStatus!=="paid",m=r.documentLabel?`${r.documentLabel} ${l?"Invoice":"Receipt"}`:l?"Invoice":"Receipt",t=e||`${m.replace(/\s+/g,"_")}_${r.receiptNumber}.pdf`;c.save(t),i({success:!0,message:"PDF receipt downloaded successfully!",filename:t})}catch(c){a({success:!1,message:"Failed to generate PDF receipt",error:c.message})}})}async printReceipt(o){if(b&&!b.closed)return{success:!0,message:"The receipt print dialog is already open."};const e=window.open("","_blank");if(!e)throw new Error("Allow pop-ups for this site to print the receipt.");b=e;let i=!1,a=!1,c=null,r=null;const l=()=>{a||(a=!0,c&&window.clearTimeout(c),r&&window.clearTimeout(r),e.removeEventListener("afterprint",l),b===e&&(b=null),e.closed||e.close())},m=()=>{if(!(i||a||e.closed)){i=!0;try{e.focus(),e.print()}catch(t){l(),console.error("Could not start receipt printing:",t)}}};try{const t=await this.generateEmailReceipt(o);return e.addEventListener("load",m,{once:!0}),e.addEventListener("afterprint",l,{once:!0}),c=window.setTimeout(m,3e3),r=window.setTimeout(l,12e4),e.document.open(),e.document.write(t),e.document.close(),e.document.readyState==="complete"&&window.setTimeout(m,0),{success:!0,message:"Print dialog opened successfully!"}}catch(t){throw l(),t}}}const q=new z;export{M as c,F as g,q as r};
