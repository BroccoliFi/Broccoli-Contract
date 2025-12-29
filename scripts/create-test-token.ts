import * as anchor from "@coral-xyz/anchor";
import { 
  PublicKey, 
  SystemProgram, 
  Connection, 
  Keypair,
  Transaction,
  sendAndConfirmTransaction
} from "@solana/web3.js";
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import * as fs from "fs";
import * as path from "path";

// Program ID from deployed contract
const PROGRAM_ID = new PublicKey("7WgAsZ8AyqSRMeS2ZUq6qv1xbtGtgznLQesZJPHKeVaQ");

async function main() {
  // Load wallet
  const walletPath = path.join(process.env.HOME || process.env.USERPROFILE || "", ".config", "solana", "id.json");
  const walletKeypair = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(walletPath, "utf-8")))
  );

  // Connect to devnet
  const connection = new Connection("https://api.devnet.solana.com", "confirmed");
  
  console.log("🥦 Creating Test Token for Broccoli Staking...");
  console.log("   Wallet:", walletKeypair.publicKey.toString());

  // Check balance
  const balance = await connection.getBalance(walletKeypair.publicKey);
  console.log("   Balance:", balance / 1e9, "SOL");

  if (balance < 0.1 * 1e9) {
    console.log("⚠️  Low balance! You may need more SOL for transactions.");
  }

  // Step 1: Create the token mint
  console.log("\n📝 Step 1: Creating token mint...");
  
  const mint = await createMint(
    connection,
    walletKeypair,      // Payer
    walletKeypair.publicKey, // Mint authority
    walletKeypair.publicKey, // Freeze authority
    6,                  // Decimals (like USDC)
    undefined,          // Keypair (generate new)
    undefined,          // Confirm options
    TOKEN_PROGRAM_ID
  );

  console.log("   ✅ Token Mint Created:", mint.toString());

  // Step 2: Create token account for the wallet
  console.log("\n📝 Step 2: Creating token account...");
  
  const tokenAccount = await getOrCreateAssociatedTokenAccount(
    connection,
    walletKeypair,
    mint,
    walletKeypair.publicKey
  );

  console.log("   ✅ Token Account:", tokenAccount.address.toString());

  // Step 3: Mint some tokens to the wallet
  console.log("\n📝 Step 3: Minting test tokens...");
  
  const mintAmount = 1_000_000 * 1e6; // 1 million tokens with 6 decimals
  
  await mintTo(
    connection,
    walletKeypair,
    mint,
    tokenAccount.address,
    walletKeypair,
    mintAmount
  );

  console.log("   ✅ Minted:", (mintAmount / 1e6).toLocaleString(), "TEST tokens");

  // Step 4: Create the staking pool for this token
  console.log("\n📝 Step 4: Creating staking pool...");

  // Load IDL
  const idlPath = path.join(__dirname, "..", "target", "idl", "broccoli_contract.json");
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf-8"));

  // Create provider and program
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
    [Buffer.from("staking_pool"), mint.toBuffer()],
    PROGRAM_ID
  );

  const [poolVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool_vault"), mint.toBuffer()],
    PROGRAM_ID
  );

  const [rewardVaultPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("reward_vault"), mint.toBuffer()],
    PROGRAM_ID
  );

  console.log("   Global Pool PDA:", globalPoolPda.toString());
  console.log("   Staking Pool PDA:", stakingPoolPda.toString());
  console.log("   Pool Vault PDA:", poolVaultPda.toString());
  console.log("   Reward Vault PDA:", rewardVaultPda.toString());

  try {
    const tx = await (program.methods as any)
      .createStakingPool("TEST Pool")
      .accounts({
        globalPool: globalPoolPda,
        stakingPool: stakingPoolPda,
        tokenMint: mint,
        poolVault: poolVaultPda,
        rewardVault: rewardVaultPda,
        authority: walletKeypair.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("   ✅ Staking Pool Created!");
    console.log("   Transaction:", tx);
    console.log("   View: https://explorer.solana.com/tx/" + tx + "?cluster=devnet");
  } catch (error: any) {
    if (error.message?.includes("already in use")) {
      console.log("   ℹ️  Staking pool already exists for this token");
    } else {
      console.error("   ❌ Error creating pool:", error.message);
      throw error;
    }
  }

  // Summary
  console.log("\n" + "=".repeat(60));
  console.log("🎉 TEST TOKEN CREATED SUCCESSFULLY!");
  console.log("=".repeat(60));
  console.log("\n📋 Token Details:");
  console.log("   Mint Address:", mint.toString());
  console.log("   Token Account:", tokenAccount.address.toString());
  console.log("   Your Balance:", (mintAmount / 1e6).toLocaleString(), "TEST");
  console.log("\n📋 Staking Pool:");
  console.log("   Pool Address:", stakingPoolPda.toString());
  console.log("\n🔗 View on Explorer:");
  console.log("   https://explorer.solana.com/address/" + mint.toString() + "?cluster=devnet");
  console.log("\n💡 Next Steps:");
  console.log("   1. Update the frontend with this token mint address");
  console.log("   2. Test staking tokens");
  console.log("   3. Test unstaking tokens");
  console.log("   4. Test claiming rewards");

  // Save token info to a file for easy reference
  const tokenInfo = {
    network: "devnet",
    tokenMint: mint.toString(),
    tokenAccount: tokenAccount.address.toString(),
    stakingPool: stakingPoolPda.toString(),
    poolVault: poolVaultPda.toString(),
    rewardVault: rewardVaultPda.toString(),
    decimals: 6,
    initialSupply: mintAmount / 1e6,
    createdAt: new Date().toISOString(),
  };

  fs.writeFileSync(
    path.join(__dirname, "..", "test-token-info.json"),
    JSON.stringify(tokenInfo, null, 2)
  );

  console.log("\n📁 Token info saved to: test-token-info.json");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

