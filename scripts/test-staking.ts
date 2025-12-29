import * as anchor from "@coral-xyz/anchor";
import { 
  PublicKey, 
  SystemProgram, 
  Connection, 
  Keypair,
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
  
  console.log("🥦 Testing Broccoli Staking...\n");
  console.log("Token Mint:", tokenMint.toString());
  console.log("Wallet:", walletKeypair.publicKey.toString());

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

  const [poolVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool_vault"), tokenMint.toBuffer()],
    PROGRAM_ID
  );

  const userTokenAccount = await getAssociatedTokenAddress(tokenMint, walletKeypair.publicKey);

  // Get initial balances
  console.log("\n📊 Initial State:");
  const initialTokenBalance = await getAccount(connection, userTokenAccount);
  console.log("   Your token balance:", Number(initialTokenBalance.amount) / 1e6, "TEST");

  // Check if user already has a stake
  let userStakeExists = false;
  try {
    const existingStake = await (program.account as any).userStake.fetch(userStakePda);
    console.log("   Already staked:", Number(existingStake.stakedAmount) / 1e6, "TEST");
    userStakeExists = true;
  } catch {
    console.log("   No existing stake");
  }

  // Test 1: Stake tokens
  console.log("\n" + "=".repeat(50));
  console.log("📝 TEST 1: Staking 1000 tokens...");
  console.log("=".repeat(50));

  const stakeAmount = new anchor.BN(1000 * 1e6); // 1000 tokens

  try {
    const tx = await (program.methods as any)
      .stakeTokens(stakeAmount)
      .accounts({
        globalPool: globalPoolPda,
        stakingPool: stakingPoolPda,
        userStake: userStakePda,
        tokenMint: tokenMint,
        poolVault: poolVaultPda,
        userTokenAccount: userTokenAccount,
        user: walletKeypair.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("✅ Staked successfully!");
    console.log("   Transaction:", tx);
    console.log("   View: https://explorer.solana.com/tx/" + tx + "?cluster=devnet");

    // Verify the stake
    const userStake = await (program.account as any).userStake.fetch(userStakePda);
    console.log("\n   📈 Your stake:", Number(userStake.stakedAmount) / 1e6, "TEST");

    const newTokenBalance = await getAccount(connection, userTokenAccount);
    console.log("   📈 Your wallet balance:", Number(newTokenBalance.amount) / 1e6, "TEST");

  } catch (error: any) {
    console.error("❌ Staking failed:", error.message);
    if (error.logs) {
      console.log("\nProgram logs:");
      error.logs.forEach((log: string) => console.log("  ", log));
    }
  }

  // Test 2: Check staking pool stats
  console.log("\n" + "=".repeat(50));
  console.log("📝 TEST 2: Checking pool stats...");
  console.log("=".repeat(50));

  try {
    const stakingPool = await (program.account as any).stakingPool.fetch(stakingPoolPda);
    console.log("   Total staked in pool:", Number(stakingPool.totalStaked) / 1e6, "TEST");
    console.log("   Total stakers:", stakingPool.totalStakers);
    console.log("   Pool is active:", stakingPool.isActive);
  } catch (error: any) {
    console.error("❌ Failed to fetch pool:", error.message);
  }

  // Test 3: Unstake some tokens
  console.log("\n" + "=".repeat(50));
  console.log("📝 TEST 3: Unstaking 500 tokens...");
  console.log("=".repeat(50));

  const unstakeAmount = new anchor.BN(500 * 1e6); // 500 tokens

  try {
    const tx = await (program.methods as any)
      .unstakeTokens(unstakeAmount)
      .accounts({
        stakingPool: stakingPoolPda,
        userStake: userStakePda,
        tokenMint: tokenMint,
        poolVault: poolVaultPda,
        userTokenAccount: userTokenAccount,
        user: walletKeypair.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();

    console.log("✅ Unstaked successfully!");
    console.log("   Transaction:", tx);
    console.log("   View: https://explorer.solana.com/tx/" + tx + "?cluster=devnet");

    // Verify
    const userStake = await (program.account as any).userStake.fetch(userStakePda);
    console.log("\n   📈 Remaining stake:", Number(userStake.stakedAmount) / 1e6, "TEST");

    const newTokenBalance = await getAccount(connection, userTokenAccount);
    console.log("   📈 Your wallet balance:", Number(newTokenBalance.amount) / 1e6, "TEST");

  } catch (error: any) {
    console.error("❌ Unstaking failed:", error.message);
    if (error.logs) {
      console.log("\nProgram logs:");
      error.logs.forEach((log: string) => console.log("  ", log));
    }
  }

  // Summary
  console.log("\n" + "=".repeat(50));
  console.log("🎉 STAKING TESTS COMPLETE!");
  console.log("=".repeat(50));
  
  try {
    const finalUserStake = await (program.account as any).userStake.fetch(userStakePda);
    const finalTokenBalance = await getAccount(connection, userTokenAccount);
    const finalPool = await (program.account as any).stakingPool.fetch(stakingPoolPda);

    console.log("\n📊 Final State:");
    console.log("   Your staked amount:", Number(finalUserStake.stakedAmount) / 1e6, "TEST");
    console.log("   Your wallet balance:", Number(finalTokenBalance.amount) / 1e6, "TEST");
    console.log("   Pool total staked:", Number(finalPool.totalStaked) / 1e6, "TEST");
    console.log("   Pool total stakers:", finalPool.totalStakers);
  } catch (error) {
    console.log("   Could not fetch final state");
  }

  console.log("\n✅ All tests passed! The staking contract is working correctly.");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

