import * as anchor from "@coral-xyz/anchor";
import { PublicKey, SystemProgram, Connection, Keypair } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";

// Program ID from your deployed contract
const PROGRAM_ID = new PublicKey("7WgAsZ8AyqSRMeS2ZUq6qv1xbtGtgznLQesZJPHKeVaQ");

async function main() {
  // Load wallet from default location
  const walletPath = path.join(process.env.HOME || process.env.USERPROFILE || "", ".config", "solana", "id.json");
  const walletKeypair = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(walletPath, "utf-8")))
  );

  // Connect to devnet
  const connection = new Connection("https://api.devnet.solana.com", "confirmed");
  const wallet = new anchor.Wallet(walletKeypair);
  const provider = new anchor.AnchorProvider(connection, wallet, {
    preflightCommitment: "confirmed",
  });
  anchor.setProvider(provider);

  console.log("🥦 Initializing Broccoli Staking...");
  console.log("   Wallet:", provider.wallet.publicKey.toString());
  console.log("   Network: devnet");

  // Load IDL from file
  const idlPath = path.join(__dirname, "..", "target", "idl", "broccoli_contract.json");
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf-8"));
  
  // Create program interface
  const program = new anchor.Program(idl, provider);

  // Derive the global pool PDA
  const [globalPoolPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("global_pool")],
    PROGRAM_ID
  );

  console.log("   Global Pool PDA:", globalPoolPda.toString());

  // Check if already initialized
  try {
    const existingPool = await connection.getAccountInfo(globalPoolPda);
    if (existingPool) {
      console.log("\n✅ Global Pool already initialized!");
      console.log("   Account exists with", existingPool.data.length, "bytes");
      return;
    }
  } catch (e) {
    // Continue
  }

  // Initialize the global pool
  const rewardRateBps = 1000; // 10% APY base rate
  const minStakeAmount = new anchor.BN(1_000_000); // 1 token (with 6 decimals)

  console.log("\n   Initializing with:");
  console.log("   - Reward Rate:", rewardRateBps, "bps (10%)");
  console.log("   - Min Stake:", minStakeAmount.toString(), "tokens");

  try {
    const tx = await (program.methods as any)
      .initializeGlobalPool(rewardRateBps, minStakeAmount)
      .accounts({
        globalPool: globalPoolPda,
        authority: provider.wallet.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    console.log("\n🎉 Global Pool Initialized!");
    console.log("   Transaction:", tx);
    console.log("   View: https://explorer.solana.com/tx/" + tx + "?cluster=devnet");
    
  } catch (error: any) {
    if (error.message?.includes("already in use")) {
      console.log("\n✅ Global Pool already initialized!");
    } else {
      console.error("❌ Error:", error.message || error);
      throw error;
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
