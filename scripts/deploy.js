const fs = require('fs');
const path = require('path');
const hre = require('hardhat');

async function main() {
  console.log(`Deploying AgroTrack to network: ${hre.network.name}...`);
  const AgroTrack = await hre.ethers.getContractFactory('AgroTrack');
  const contract = await AgroTrack.deploy();
  await contract.waitForDeployment();

  const address = await contract.getAddress();
  console.log(`AgroTrack deployed successfully at: ${address}`);

  const artifact = await hre.artifacts.readArtifact('AgroTrack');
  const outputPath = path.join(__dirname, '../backend/services/agroTrackArtifact.json');
  fs.writeFileSync(
    outputPath,
    JSON.stringify(
      {
        contractName: artifact.contractName,
        address,
        network: hre.network.name,
        abi: artifact.abi
      },
      null,
      2
    )
  );
  console.log(`Artifact disimpan ke: ${outputPath}`);
  console.log(`\nTambahkan ke .env / Vercel Environment Variables:\nCONTRACT_ADDRESS=${address}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
