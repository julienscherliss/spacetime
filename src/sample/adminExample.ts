import type { HealthMetrics } from '@/components/AdminPanel';

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString();
const series = (values: number[]) => values.map((value,i) => ({date:day(i-13), value}));
const names = ['June Lee', 'Marin Torres', 'Sam Bell', 'Charlie Chen', 'Robin Hill', 'Alex Rivera'];

export const adminExample: HealthMetrics = {
  health: {status:'healthy', message:'All systems operational'},
  userHealth: {
    totalUsers:24, newUsers24h:2, newUsers7d:8, dau:9, wau:19, retentionPct:58,
    avgTasksPerUser:28, dormantPct:21, activeUsers:22, paidUsers:12, lifetimeUsers:4,
    trialUsers:6, foundingUsers:8, unpricedUsers:0, monthlyRevenue:36.5,
    dauOverTime:series([3,5,4,6,6,4,6,7,6,8,10,7,8,9]),
    newUsersOverTime:series([0,1,1,0,2,1,0,1,2,0,1,1,1,2]),
  },
  reliability:{totalTaskOps:672,completedTasks:420,completionRate:63},
  performance:{totalQueries:0},
  cost:{
    totalStorageGB:0.02,totalStorageBytes:20971520,totalFiles:40,avgFileSize:512,filesPerUser:1.7,
    topStorageUsers:[], estimatedDbBytes:10485760,
    limits:{storageBytes:1073741824,dbSizeBytes:536870912,egressBytes:0,mau:0,edgeFunctionInvocations:0,
      edgeFunctionCount:0,realtimeMessages:0,realtimeConnections:0},
  },
  alerts:[],
  users:Array.from({length:24},(_,i)=>({
    user_id:'sample-'+(i+1),display_name:names[i] ?? 'Example customer '+(i+1),
    status:i<6?'trialing':i<22?'active':'cancelled',lifetime_access:i>=18 && i<22,
    plan:i<6 || i>=18?null:i%2?'monthly':'yearly',trial_end:day(6-i),created_at:day(-1-i),
    stripe_customer_id:null,taskCount:5+2*i,lastActive:day(i<9?0:i-8),
  })),
};
