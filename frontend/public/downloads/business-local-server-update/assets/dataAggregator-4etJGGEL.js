import{r as h}from"./index-IdciPet0.js";import{a5 as y,a4 as D}from"./CartesianChart-8qslClvU.js";import{g as d,a as m}from"./apiService-dDHsEmfP.js";var S=["axis"],R=h.forwardRef((p,e)=>h.createElement(y,{chartName:"LineChart",defaultTooltipEventType:"axis",validateTooltipEventTypes:S,tooltipPayloadSearcher:D,categoricalChartProps:p,ref:e}));class v{constructor(){this.tables={orders:"orders",orderItems:"order_items",products:"products",customers:"customers",inventory:"inventory",suppliers:"suppliers",users:"users",payments:"payments",categories:"categories"}}getDateRange(e){const t=new Date,a=new Date(t.getFullYear(),t.getMonth(),t.getDate());switch(e){case"today":return{start:a,end:new Date(a.getTime()+1440*60*1e3-1)};case"yesterday":const r=new Date(a.getTime()-1440*60*1e3);return{start:r,end:new Date(r.getTime()+1440*60*1e3-1)};case"last7days":return{start:new Date(a.getTime()-10080*60*1e3),end:t};case"last30days":return{start:new Date(a.getTime()-720*60*60*1e3),end:t};case"thismonth":return{start:new Date(t.getFullYear(),t.getMonth(),1),end:t};case"lastmonth":return{start:new Date(t.getFullYear(),t.getMonth()-1,1),end:new Date(t.getFullYear(),t.getMonth(),0)};case"thisyear":return{start:new Date(t.getFullYear(),0,1),end:t};case"lastyear":return{start:new Date(t.getFullYear()-1,0,1),end:new Date(t.getFullYear()-1,11,31)};default:return{start:new Date(a.getTime()-720*60*60*1e3),end:t}}}formatDate(e){return e.toISOString()}async getSalesData(e,t=null){try{if(!await d())throw new Error("Authentication required");const r=t||this.getDateRange(e),s=this.formatDate(r.start),i=this.formatDate(r.end),{data:l}=await m.getAll(this.tables.orders,{select:`
          id,
          order_number,
          total_amount,
          subtotal,
          tax_amount,
          status,
          created_at,
          customer_id,
          customers (
            id,
            first_name,
            last_name,
            email
          ),
          order_items (
            id,
            product_id,
            quantity,
            unit_price,
            subtotal,
            products (
              id,
              name,
              category_id,
              categories (
                name
              )
            )
          )
        `,filter:{created_at:{gte:s,lte:i},status:["completed","delivered"]}}),{data:c}=await m.getAll(this.tables.products,{select:`
          id,
          name,
          selling_price,
          cost_price,
          category_id,
          categories (
            name
          )
        `,filter:{is_active:!0}}),{data:o}=await m.getAll(this.tables.customers,{select:"id, first_name, last_name, email, phone_number, is_active",filter:{is_active:!0}}),n=this.processSalesData(l||[]),u=this.processProductsData(c||[],l||[]),g=this.processCustomersData(o||[]);return{sales:n,products:u,customers:g,period:e,dateRange:`${r.start.toLocaleDateString()} to ${r.end.toLocaleDateString()}`,summary:this.calculateSalesSummary(n,u,g)}}catch(a){return console.error("Error fetching sales data:",a),this.getSampleSalesData(e)}}processSalesData(e){return e.map(t=>({id:t.id,customerId:t.customer_id,amount:t.total_amount||0,subtotal:t.subtotal||0,tax:t.tax_amount||0,date:t.created_at,orderNumber:t.order_number,status:t.status,items:t.order_items?.map(a=>({productId:a.product_id,productName:a.products?.name||"Unknown",quantity:a.quantity,unitPrice:a.unit_price,subtotal:a.subtotal}))||[]}))}processProductsData(e,t){return e.map(a=>{let r=0;return t.forEach(s=>{s.order_items?.forEach(i=>{i.product_id===a.id&&(r+=i.subtotal||0)})}),{id:a.id,name:a.name,price:a.selling_price||0,cost:a.cost_price||0,sales:r,category:a.categories?.name||"Uncategorized"}})}processCustomersData(e){return e.map(t=>({id:t.id,name:`${t.first_name} ${t.last_name}`,email:t.email,phone:t.phone_number,status:t.is_active?"active":"inactive"}))}async getInventoryData(e,t=null){try{if(!await d())throw new Error("Authentication required");const r=t||this.getDateRange(e),s=this.formatDate(r.start),i=this.formatDate(r.end),{data:l}=await m.getAll(this.tables.inventory,{select:`
          id,
          product_id,
          current_stock,
          min_stock_level,
          max_stock_level,
          last_restocked,
          location,
          products (
            id,
            name,
            selling_price,
            cost_price,
            categories (
              name
            )
          )
        `}),{data:c}=await m.getAll(this.tables.orderItems,{select:`
          id,
          product_id,
          quantity,
          created_at,
          products (
            name
          )
        `,filter:{created_at:{gte:s,lte:i}}}),{data:o}=await m.getAll(this.tables.suppliers,{select:"id, name, contact_phone, email, is_active",filter:{is_active:!0}}),n=this.processInventoryData(l||[]),u=this.processMovementsData(c||[]),g=this.processSuppliersData(o||[]);return{inventory:n,movements:u,suppliers:g,period:e,dateRange:`${r.start.toLocaleDateString()} to ${r.end.toLocaleDateString()}`,summary:this.calculateInventorySummary(n,u)}}catch(a){return console.error("Error fetching inventory data:",a),this.getSampleInventoryData(e)}}processInventoryData(e){return e.map(t=>({id:t.id,productId:t.product_id,name:t.products?.name||"Unknown",quantity:t.current_stock||0,price:t.products?.cost_price||0,reorderPoint:t.min_stock_level||0,maxStock:t.max_stock_level||0,category:t.products?.categories?.name||"Uncategorized",location:t.location||"",lastRestocked:t.last_restocked}))}processMovementsData(e){return e.map(t=>({id:t.id,itemId:t.product_id,itemName:t.products?.name||"Unknown",type:"sale",quantity:t.quantity,date:t.created_at}))}processSuppliersData(e){return e.map(t=>({id:t.id,name:t.name,contact:t.contact_phone,email:t.email,status:t.is_active?"active":"inactive"}))}async getEmployeeData(e,t=null){try{if(!await d())throw new Error("Authentication required");const{data:r}=await m.getAll(this.tables.users,{select:`
          id,
          first_name,
          last_name,
          email,
          role,
          is_active,
          created_at
        `,filter:{role:["employee","manager","cashier"]}}),s=this.processEmployeesData(r||[]),i=this.generateAttendanceData(s),l=this.generatePerformanceData(s);return{employees:s,attendance:i,performance:l,period:e,dateRange:this.getDateRange(e),summary:this.calculateEmployeeSummary(s,i,l)}}catch(a){return console.error("Error fetching employee data:",a),this.getSampleEmployeeData(e)}}processEmployeesData(e){return e.map(t=>({id:t.id,name:`${t.first_name} ${t.last_name}`,email:t.email,position:t.role,department:this.getDepartmentFromRole(t.role),status:t.is_active?"active":"inactive"}))}getDepartmentFromRole(e){return{manager:"Management",cashier:"Sales",employee:"General",inventory_clerk:"Inventory",supervisor:"Operations"}[e]||"General"}generateAttendanceData(e){return e.map(t=>({employeeId:t.id,date:new Date().toISOString().split("T")[0],attendanceRate:Math.floor(Math.random()*20)+80}))}generatePerformanceData(e){return e.map(t=>({employeeId:t.id,name:t.name,rating:Math.round((Math.random()*2+3)*10)/10,sales:Math.floor(Math.random()*1e5)+5e4}))}async getFinancialData(e,t=null){try{if(!await d())throw new Error("Authentication required");const r=t||this.getDateRange(e),s=this.formatDate(r.start),i=this.formatDate(r.end),{data:l}=await m.getAll(this.tables.orders,{select:"total_amount, subtotal, tax_amount, created_at, status",filter:{created_at:{gte:s,lte:i},status:["completed","delivered"]}}),{data:c}=await m.getAll(this.tables.payments,{select:"amount, payment_method, status, created_at",filter:{created_at:{gte:s,lte:i},status:"completed"}}),o=this.processRevenueData(l||[]),n=this.generateExpensesData(),u=this.calculateProfitData(o,n);return{revenue:o,expenses:n,profit:u,period:e,dateRange:`${r.start.toLocaleDateString()} to ${r.end.toLocaleDateString()}`,summary:this.calculateFinancialSummary(o,n,u)}}catch(a){return console.error("Error fetching financial data:",a),this.getSampleFinancialData(e)}}processRevenueData(e){return e.map(t=>({id:t.id||Math.random().toString(),source:"Sales",amount:t.total_amount||0,date:t.created_at}))}generateExpensesData(){return[{id:1,category:"Inventory",amount:15e5,date:new Date().toISOString()},{id:2,category:"Salaries",amount:2e6,date:new Date().toISOString()},{id:3,category:"Utilities",amount:3e5,date:new Date().toISOString()},{id:4,category:"Rent",amount:5e5,date:new Date().toISOString()},{id:5,category:"Marketing",amount:2e5,date:new Date().toISOString()}]}calculateProfitData(e,t){const a=e.reduce((i,l)=>i+l.amount,0),r=t.reduce((i,l)=>i+l.amount,0);return[{id:1,amount:a-r,growthRate:15.5,date:new Date().toISOString()}]}async getCustomerData(e,t=null){try{if(!await d())throw new Error("Authentication required");const r=t||this.getDateRange(e),s=this.formatDate(r.start),i=this.formatDate(r.end),{data:l}=await m.getAll(this.tables.customers,{select:`
          id,
          first_name,
          last_name,
          email,
          phone_number,
          is_active,
          created_at
        `,filter:{is_active:!0}}),{data:c}=await m.getAll(this.tables.orders,{select:"id, customer_id, total_amount, created_at, status",filter:{created_at:{gte:s,lte:i}}}),o=this.processCustomersData(l||[]),n=this.processCustomerOrders(c||[]),u=this.generateCustomerFeedback(o);return{customers:o,orders:n,feedback:u,period:e,dateRange:`${r.start.toLocaleDateString()} to ${r.end.toLocaleDateString()}`,summary:this.calculateCustomerSummary(o,n,u)}}catch(a){return console.error("Error fetching customer data:",a),this.getSampleCustomerData(e)}}processCustomerOrders(e){return e.map(t=>({id:t.id,customerId:t.customer_id,amount:t.total_amount||0,date:t.created_at,status:t.status}))}generateCustomerFeedback(e){return e.slice(0,Math.min(5,e.length)).map((t,a)=>({id:a+1,customerId:t.id,rating:Math.floor(Math.random()*2)+4,comment:["Excellent service!","Good quality products","Fast delivery","Friendly staff"][a%4],date:new Date().toISOString()}))}async getSupplierData(e,t=null){try{if(!await d())throw new Error("Authentication required");const{data:r}=await m.getAll(this.tables.suppliers,{select:`
          id,
          name,
          contact_phone,
          email,
          is_active,
          created_at
        `,filter:{is_active:!0}}),s=this.processSuppliersData(r||[]),i=this.generateSupplierOrders(s),l=this.generateSupplierPerformance(s);return{suppliers:s,orders:i,performance:l,period:e,dateRange:this.getDateRange(e),summary:this.calculateSupplierSummary(s,i,l)}}catch(a){return console.error("Error fetching supplier data:",a),this.getSampleSupplierData(e)}}generateSupplierOrders(e){return e.map((t,a)=>({id:a+1,supplierId:t.id,amount:Math.floor(Math.random()*5e5)+1e5,date:new Date().toISOString()}))}generateSupplierPerformance(e){return e.map(t=>({supplierId:t.id,deliveryTime:Math.round((Math.random()*3+1)*10)/10,onTime:Math.random()>.1,quality:Math.round((Math.random()*2+3)*10)/10}))}async getDashboardData(e,t=null){try{const[a,r,s,i]=await Promise.all([this.getSalesData(e,t),this.getInventoryData(e,t),this.getEmployeeData(e,t),this.getFinancialData(e,t)]);return{sales:a,inventory:r,employees:s,financial:i,period:e,dateRange:a.dateRange,summary:this.calculateDashboardSummary(a,r,s,i)}}catch(a){return console.error("Error fetching dashboard data:",a),this.getSampleDashboardData(e)}}calculateSalesSummary(e,t,a){const r=e.reduce((o,n)=>o+(n.amount||0),0),s=e.length,i=s>0?r/s:0,l=new Set(e.map(o=>o.customerId)).size,c=t.reduce((o,n)=>(n.sales||0)>(o.sales||0)?n:o,t[0]||{name:"N/A",sales:0});return{totalSales:Math.round(r),totalOrders:s,avgOrderValue:Math.round(i),uniqueCustomers:l,topProduct:c.name,topProductSales:Math.round(c.sales||0),conversionRate:a.length>0?(s/a.length*100).toFixed(1):"0"}}calculateInventorySummary(e,t){const a=e.length,r=e.reduce((c,o)=>c+(o.quantity||0)*(o.price||0),0),s=e.filter(c=>(c.quantity||0)<(c.reorderPoint||0)).length,i=a>0?e.reduce((c,o)=>c+(o.quantity||0),0)/a:0,l=t.length>0&&a>0?t.reduce((c,o)=>c+(o.quantity||0),0)/a:0;return{totalItems:a,totalValue:Math.round(r),lowStockItems:s,avgStockLevel:Math.round(i),turnoverRate:l.toFixed(2),stockLevel:a>0?Math.round((1-s/a)*100):100}}calculateEmployeeSummary(e,t,a){const r=e.length,s=e.filter(o=>o.status==="active").length,i=t.length>0?t.reduce((o,n)=>o+(n.attendanceRate||0),0)/t.length:0,l=a.length>0?a.reduce((o,n)=>o+(n.rating||0),0)/a.length:0,c=a.reduce((o,n)=>(n.rating||0)>(o.rating||0)?n:o,a[0]||{name:"N/A",rating:0});return{totalEmployees:r,activeEmployees:s,avgAttendance:Math.round(i),avgPerformance:l.toFixed(1),topPerformer:c.name,topPerformerRating:c.rating||0,productivity:Math.round(i*l/10)}}calculateFinancialSummary(e,t,a){const r=e.reduce((o,n)=>o+(n.amount||0),0),s=t.reduce((o,n)=>o+(n.amount||0),0),i=r-s,l=r>0?i/r*100:0,c=r>0?s/r*100:0;return{totalRevenue:Math.round(r),totalExpenses:Math.round(s),netProfit:Math.round(i),profitMargin:l.toFixed(1),expenseRatio:c.toFixed(1),growthRate:a.length>0&&a[0].growthRate||0}}calculateCustomerSummary(e,t,a){const r=e.length,s=e.filter(n=>n.status==="active").length,i=t.length,l=i>0?t.reduce((n,u)=>n+(u.amount||0),0)/i:0,c=a.length>0?a.reduce((n,u)=>n+(u.rating||0),0)/a.length:0,o=a.length>0?a.filter(n=>(n.rating||0)>=4).length/a.length*100:0;return{totalCustomers:r,activeCustomers:s,totalOrders:i,avgOrderValue:Math.round(l),avgRating:c.toFixed(1),satisfactionRate:o.toFixed(1),retentionRate:r>0?(s/r*100).toFixed(1):"0"}}calculateSupplierSummary(e,t,a){const r=e.length,s=e.filter(n=>n.status==="active").length,i=t.length,l=a.length>0?a.reduce((n,u)=>n+(u.deliveryTime||0),0)/a.length:0,c=a.length>0?a.filter(n=>n.onTime).length/a.length*100:0,o=a.length>0?a.reduce((n,u)=>n+(u.quality||0),0)/a.length:0;return{totalSuppliers:r,activeSuppliers:s,totalOrders:i,avgDeliveryTime:l.toFixed(1),onTimeRate:c.toFixed(1),avgQuality:o.toFixed(1),reliabilityScore:Math.round((c+o*20)/2)}}calculateDashboardSummary(e,t,a,r){return{totalRevenue:r.summary.totalRevenue,totalProfit:r.summary.netProfit,totalCustomers:e.summary.uniqueCustomers,totalEmployees:a.summary.totalEmployees,inventoryValue:t.summary.totalValue,lowStockItems:t.summary.lowStockItems,avgPerformance:a.summary.avgPerformance,profitMargin:r.summary.profitMargin}}getSampleSalesData(e){const t=[{id:1,customerId:1,amount:5e4,quantity:2,date:new Date().toISOString()},{id:2,customerId:2,amount:75e3,quantity:3,date:new Date().toISOString()}],a=[{id:1,name:"Ugandan Coffee",price:25e3,sales:15e4,category:"Beverages"},{id:2,name:"Fresh Matooke",price:25e3,sales:125e3,category:"Produce"}],r=[{id:1,name:"John Mukasa",email:"john@email.com",phone:"+256700123456",status:"active"},{id:2,name:"Sarah Nakato",email:"sarah@email.com",phone:"+256700123457",status:"active"}];return{sales:t,products:a,customers:r,period:e,dateRange:this.getDateRange(e),summary:this.calculateSalesSummary(t,a,r)}}getSampleInventoryData(e){const t=[{id:1,name:"Ugandan Coffee",quantity:450,price:25e3,reorderPoint:100,category:"Beverages"},{id:2,name:"Sugar",quantity:89,price:5e3,reorderPoint:150,category:"Pantry"}],a=[{id:1,itemId:1,type:"sale",quantity:10,date:new Date().toISOString()}];return{inventory:t,movements:a,suppliers:[{id:1,name:"Uganda Coffee Co.",contact:"+256700111111",email:"info@ugandacoffee.ug",status:"active"}],period:e,dateRange:this.getDateRange(e),summary:this.calculateInventorySummary(t,a)}}getSampleEmployeeData(e){const t=[{id:1,name:"Alice Namukasa",position:"Manager",department:"Sales",status:"active"}],a=[{employeeId:1,date:new Date().toISOString().split("T")[0],attendanceRate:100}],r=[{employeeId:1,name:"Alice Namukasa",rating:4.8,sales:15e4}];return{employees:t,attendance:a,performance:r,period:e,dateRange:this.getDateRange(e),summary:this.calculateEmployeeSummary(t,a,r)}}getSampleFinancialData(e){const t=[{id:1,source:"Sales",amount:3e5,date:new Date().toISOString()}],a=[{id:1,category:"Inventory",amount:15e4,date:new Date().toISOString()}],r=[{id:1,amount:15e4,growthRate:15.5,date:new Date().toISOString()}];return{revenue:t,expenses:a,profit:r,period:e,dateRange:this.getDateRange(e),summary:this.calculateFinancialSummary(t,a,r)}}getSampleCustomerData(e){const t=[{id:1,name:"John Mukasa",email:"john@email.com",phone:"+256700123456",status:"active"}],a=[{id:1,customerId:1,amount:5e4,date:new Date().toISOString()}],r=[{id:1,customerId:1,rating:5,comment:"Excellent service!",date:new Date().toISOString()}];return{customers:t,orders:a,feedback:r,period:e,dateRange:this.getDateRange(e),summary:this.calculateCustomerSummary(t,a,r)}}getSampleSupplierData(e){const t=[{id:1,name:"Uganda Coffee Co.",contact:"+256700111111",email:"info@ugandacoffee.ug",status:"active"}],a=[{id:1,supplierId:1,amount:1e5,date:new Date().toISOString()}],r=[{supplierId:1,deliveryTime:2.5,onTime:!0,quality:4.8}];return{suppliers:t,orders:a,performance:r,period:e,dateRange:this.getDateRange(e),summary:this.calculateSupplierSummary(t,a,r)}}getSampleDashboardData(e){const t=this.getSampleSalesData(e),a=this.getSampleInventoryData(e),r=this.getSampleEmployeeData(e),s=this.getSampleFinancialData(e);return{sales:t,inventory:a,employees:r,financial:s,period:e,dateRange:t.dateRange,summary:this.calculateDashboardSummary(t,a,r,s)}}}const I=new v;export{I as D,R as L};
