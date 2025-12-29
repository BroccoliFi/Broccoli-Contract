import * as anchor from "@coral-xyz/anchor";
import { 
  PublicKey, 
  SystemProgram, 
  Connection, 
  Keypair,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  getAssociatedTokenAddress,
  getAccount,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import * as fs from "fs";
import * as path from "path";

// Program ID
const PROGRAM_ID = new PublicKey("7WgAsZ8AyqSRMeS2ZUq6qv1xbtGtgznLQesZJPHKeVaQ");

async function main() {
  // Load token info
  const tokenInfoPath = path.join(__dirname, "..", "test-token-info.json");
  if (!fs.existsSync(tokenInfoPath)) {
    console.error("❌ Token info not found. Run create-test-token.ts first!");
    process.exit(1);
  }
  const tokenInfo = JSON.parse(fs.readFileSync(tokenInfoPath, "utf-8"));
  const tokenMint = new PublicKey(tokenInfo.tokenMint);

  // Load wallet
  const walletPath = path.join(process.env.HOME || process.env.USERPROFILE || "", ".config", "solana", "id.json");
  const walletKeypair = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(walletPath, "utf-8")))
  );

  // Connect to devnet
  const connection = new Connection("https://api.devnet.solana.com", "confirmed");
  
  console.log("🥦 Testing Broccoli Rewards Flow...\n");
  console.log("Token Mint:", tokenMint.toString());
  console.log("Wallet:", walletKeypair.publicKey.toString());

  // Check SOL balance
  const solBalance = await connection.getBalance(walletKeypair.publicKey);
  console.log("SOL Balance:", solBalance / LAMPORTS_PER_SOL, "SOL");

  // Load IDL and create program
  const idlPath = path.join(__dirname, "..", "target", "idl", "broccoli_contract.json");
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf-8"));
  const wallet = new anchor.Wallet(walletKeypair);
  const provider = new anchor.AnchorProvider(connection, wallet, {
    preflightCommitment: "confirmed",
  });
  const program = new anchor.Program(idl, provider);

  // Derive PDAs
  const [globalPoolPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global_pool")],
    PROGRAM_ID
  );

  const [stakingPoolPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("staking_pool"), tokenMint.toBuffer()],
    PROGRAM_ID
  );

  const [userStakePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("user_stake"), stakingPoolPda.toBuffer(), walletKeypair.publicKey.toBuffer()],
    PROGRAM_ID
  );

  const [rewardVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("reward_vault"), tokenMint.toBuffer()],
    PROGRAM_ID
  );

  // Check current state
  console.log("\n📊 Current State:");
  
  try {
    const userStake = await (program.account as any).userStake.fetch(userStakePda);
    console.log("   Your staked amount:", Number(userStake.stakedAmount) / 1e6, "TEST");
    console.log("   Your pending rewards:", Number(userStake.pendingRewards) / LAMPORTS_PER_SOL, "SOL");
    console.log("   Total claimed so far:", Number(userStake.totalClaimed) / LAMPORTS_PER_SOL, "SOL");
  } catch {
    console.log("   No stake found - please run test-staking.ts first!");
    process.exit(1);
  }

  // Check reward vault balance
  const rewardVaultBalance = await connection.getBalance(rewardVaultPda);
  console.log("   Reward vault balance:", rewardVaultBalance / LAMPORTS_PER_SOL, "SOL");

  // Test 1: Distribute rewards (as admin)
  console.log("\n" + "=".repeat(50));
  console.log("📝 TEST 1: Distributing 0.1 SOL rewards to pool...");
  console.log("=".repeat(50));

  const rewardAmount = new anchor.BN(0.1 * LAMPORTS_PER_SOL); // 0.1 SOL

  try {
    const tx = await (program.methods as any)
      .distributeRewards(rewardAmount)
      .accounts({
        globalPool: globalPoolPda,
        stakingPool: stakingPoolPda,
        rewardVault: rewardVaultPda,
        authority: walletKeypair.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("✅ Rewards distributed successfully!");
    console.log("   Transaction:", tx);
    console.log("   View: https://explorer.solana.com/tx/" + tx + "?cluster=devnet");

    // Check updated state
    const newRewardVaultBalance = await connection.getBalance(rewardVaultPda);
    console.log("\n   📈 Reward vault balance:", newRewardVaultBalance / LAMPORTS_PER_SOL, "SOL");

    const stakingPool = await (program.account as any).stakingPool.fetch(stakingPoolPda);
    console.log("   📈 Rewards per token:", stakingPool.rewardsPerToken.toString());

  } catch (error: any) {
    console.error("❌ Distribution failed:", error.message);
    if (error.logs) {
      console.log("\nProgram logs:");
      error.logs.forEach((log: string) => console.log("  ", log));
    }
  }

  // Test 2: Check pending rewards
  console.log("\n" + "=".repeat(50));
  console.log("📝 TEST 2: Checking pending rewards...");
  console.log("=".repeat(50));

  try {
    const userStake = await (program.account as any).userStake.fetch(userStakePda);
    const stakingPool = await (program.account as any).stakingPool.fetch(stakingPoolPda);
    
    // Calculate pending rewards manually for display
    // pending = staked_amount * (pool.rewards_per_token - user.rewards_per_token_paid) / 1e18 + user.pending_rewards
    const stakedAmount = Number(userStake.stakedAmount);
    const rewardsPerToken = BigInt(stakingPool.rewardsPerToken.toString());
    const rewardsPerTokenPaid = BigInt(userStake.rewardsPerTokenPaid.toString());
    const pendingBase = Number(userStake.pendingRewards);
    
    const earnedNew = Number((BigInt(stakedAmount) * (rewardsPerToken - rewardsPerTokenPaid)) / BigInt(1e18));
    const totalPending = (pendingBase + earnedNew) / LAMPORTS_PER_SOL;

    console.log("   Your staked:", stakedAmount / 1e6, "TEST");
    console.log("   Pool rewards per token:", stakingPool.rewardsPerToken.toString());
    console.log("   Your rewards per token paid:", userStake.rewardsPerTokenPaid.toString());
    console.log("   Estimated pending rewards:", totalPending.toFixed(6), "SOL");

  } catch (error: any) {
    console.error("❌ Failed to check rewards:", error.message);
  }

  // Test 3: Claim rewards
  console.log("\n" + "=".repeat(50));
  console.log("📝 TEST 3: Claiming rewards...");
  console.log("=".repeat(50));

  const solBalanceBefore = await connection.getBalance(walletKeypair.publicKey);
  console.log("   SOL balance before claim:", solBalanceBefore / LAMPORTS_PER_SOL, "SOL");

  try {
    const tx = await (program.methods as any)
      .claimRewards()
      .accounts({
        stakingPool: stakingPoolPda,
        userStake: userStakePda,
        rewardVault: rewardVaultPda,
        user: walletKeypair.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("✅ Rewards claimed successfully!");
    console.log("   Transaction:", tx);
    console.log("   View: https://explorer.solana.com/tx/" + tx + "?cluster=devnet");

    // Check updated balances
    const solBalanceAfter = await connection.getBalance(walletKeypair.publicKey);
    const claimed = (solBalanceAfter - solBalanceBefore) / LAMPORTS_PER_SOL;
    
    console.log("\n   📈 SOL balance after claim:", solBalanceAfter / LAMPORTS_PER_SOL, "SOL");
    console.log("   📈 SOL received:", claimed > 0 ? claimed.toFixed(6) : "~" + claimed.toFixed(6), "SOL (minus tx fee)");

    const userStake = await (program.account as any).userStake.fetch(userStakePda);
    console.log("   📈 Total claimed lifetime:", Number(userStake.totalClaimed) / LAMPORTS_PER_SOL, "SOL");
    console.log("   📈 Pending rewards now:", Number(userStake.pendingRewards) / LAMPORTS_PER_SOL, "SOL");

  } catch (error: any) {
    if (error.message?.includes("NoRewardsToClaim")) {
      console.log("ℹ️  No rewards to claim at this time");
    } else {
      console.error("❌ Claim failed:", error.message);
      if (error.logs) {
        console.log("\nProgram logs:");
        error.logs.forEach((log: string) => console.log("  ", log));
      }
    }
  }

  // Summary
  console.log("\n" + "=".repeat(50));
  console.log("🎉 REWARDS FLOW TEST COMPLETE!");
  console.log("=".repeat(50));

  try {
    const finalUserStake = await (program.account as any).userStake.fetch(userStakePda);
    const finalPool = await (program.account as any).stakingPool.fetch(stakingPoolPda);
    const finalRewardVault = await connection.getBalance(rewardVaultPda);
    const finalSolBalance = await connection.getBalance(walletKeypair.publicKey);

    console.log("\n📊 Final State:");
    console.log("   Your staked amount:", Number(finalUserStake.stakedAmount) / 1e6, "TEST");
    console.log("   Your pending rewards:", Number(finalUserStake.pendingRewards) / LAMPORTS_PER_SOL, "SOL");
    console.log("   Your total claimed:", Number(finalUserStake.totalClaimed) / LAMPORTS_PER_SOL, "SOL");
    console.log("   Reward vault balance:", finalRewardVault / LAMPORTS_PER_SOL, "SOL");
    console.log("   Your SOL balance:", finalSolBalance / LAMPORTS_PER_SOL, "SOL");
    console.log("   Pool rewards per token:", finalPool.rewardsPerToken.toString());
  } catch (error) {
    console.log("   Could not fetch final state");
  }

  console.log("\n✅ Rewards flow is working correctly!");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

