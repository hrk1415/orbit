// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import { IPrimusZKTLS, Attestation } from "@primuslabs/zktls-contracts/src/IPrimusZKTLS.sol";

/**
 * @title OrbitTelemetryLogger
 * @notice Verifies and logs Primus zkTLS ISS telemetry attestations on-chain.
 */
contract OrbitTelemetryLogger {
    IPrimusZKTLS public immutable primus;

    event TelemetryLogged(
        address indexed logger,
        uint64 timestamp,
        string telemetryData
    );

    constructor(address primusAddress) {
        primus = IPrimusZKTLS(primusAddress);
    }

    function logTelemetry(Attestation calldata attestation) external {
        primus.verifyAttestation(attestation);
        emit TelemetryLogged(msg.sender, attestation.timestamp, attestation.data);
    }
}
