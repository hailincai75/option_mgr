package com.optionmgr;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;

/** The application has no login: its ports must only answer on this computer. */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
class LoopbackOnlyTest {

    @LocalServerPort
    private int port;

    @Test
    void httpPortAnswersOnLoopbackOnly() throws IOException {
        connect(InetAddress.getByName("127.0.0.1"));

        List<InetAddress> others = NetworkInterface.networkInterfaces()
                .flatMap(NetworkInterface::inetAddresses)
                .filter(a -> a instanceof Inet4Address && !a.isLoopbackAddress())
                .toList();
        for (InetAddress address : others) {
            assertThatThrownBy(() -> connect(address)).as("connect to %s", address).isInstanceOf(IOException.class);
        }
    }

    @Test
    void databasePortIsBoundToLoopbackUnlessSetExplicitly() {
        String before = System.getProperty(OptionMgrApplication.H2_BIND_ADDRESS);
        try {
            System.clearProperty(OptionMgrApplication.H2_BIND_ADDRESS);
            OptionMgrApplication.bindDatabasePortToLoopback();
            assertThat(System.getProperty(OptionMgrApplication.H2_BIND_ADDRESS)).isEqualTo("127.0.0.1");

            System.setProperty(OptionMgrApplication.H2_BIND_ADDRESS, "127.0.0.2");
            OptionMgrApplication.bindDatabasePortToLoopback();
            assertThat(System.getProperty(OptionMgrApplication.H2_BIND_ADDRESS)).isEqualTo("127.0.0.2");
        } finally {
            if (before == null) {
                System.clearProperty(OptionMgrApplication.H2_BIND_ADDRESS);
            } else {
                System.setProperty(OptionMgrApplication.H2_BIND_ADDRESS, before);
            }
        }
    }

    private void connect(InetAddress address) throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(address, port), 2_000);
        }
    }
}
